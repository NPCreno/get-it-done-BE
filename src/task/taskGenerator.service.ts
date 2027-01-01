import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import {
  DEFAULT_TZ,
  isValidTimeZone,
  localDayEnd,
} from 'src/common/local-time';
import { TaskTemplateEntity } from './models/taskTemplate.entity';
import { newGeneratedTaskId } from './task-ids';
import { OnEvent } from '@nestjs/event-emitter';
import { SERIES_RESTORED, SeriesRestoredEvent } from 'src/trash/trash.service';
import {
  dueOn,
  nextBeyondWindow,
  Occurrence,
  occurrences,
  windowDates,
} from './recurrence-dates';

export interface GeneratorResult {
  templates: number;
  /** Instances inserted. */
  created: number;
  /** Open old-style instances moved to 23:59 local. */
  repaired: number;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `timestamp` columns hold UTC wall time (src/utc.ts): send them as such. */
const utcWall = (d: Date) => d.toISOString().slice(0, 23);

/**
 * BUG-09a: expands recurring templates into task instances.
 *
 * Each template gets an instance for every local calendar date in a rolling
 * 31-day window (today through today + 30 in the owner's `user.timeZone`,
 * UTC when unset) that its rule matches; see `recurrence-dates.ts`. Each is
 * due 23:59 local on its date and carries that date in `occurrenceDate`.
 * Inserts are `ON CONFLICT ("templateId", "occurrenceDate") DO NOTHING`
 * against the unique partial index `UQ_task_template_occurrence`, so
 * concurrent runs (boot, cron, a recurring create) are safe, and a
 * soft-deleted instance keeps blocking its date.
 *
 * The same run repairs open instances the old generator made: due exactly
 * `occurrenceDate` 23:59 (UTC wall time), not Complete, dated today or later
 * -> 23:59 local. Rows the user edited or completed are never touched.
 *
 * Runs hourly (midnight differs by zone), at boot without being awaited (a
 * Render wake is not delayed), and for one template on a recurring create.
 */
@Injectable()
export class TaskGeneratorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskGeneratorService.name);
  private readonly BATCH_SIZE = 100;
  private boot: Promise<unknown> | null = null;

  constructor(
    @InjectRepository(TaskTemplateEntity)
    private readonly taskTemplateRepository: Repository<TaskTemplateEntity>,
  ) {}

  /** The clock. Int tests pin it (`jest.spyOn(generator, 'now')`). */
  now(): Date {
    return new Date();
  }

  onModuleInit(): void {
    this.boot = this.run().catch((e) =>
      this.logger.error(`Boot run failed: ${msg(e)}`),
    );
  }

  /** An in-flight boot run finishes before the connection closes. */
  async onModuleDestroy(): Promise<void> {
    await this.boot;
  }

  /** Every template, 100 at a time, ordered by id. */
  @Cron('0 * * * *')
  async run(): Promise<GeneratorResult> {
    const now = this.now();
    const total: GeneratorResult = { templates: 0, created: 0, repaired: 0 };
    let lastId = 0;
    for (;;) {
      const batch = await this.taskTemplateRepository.find({
        where: { id: MoreThan(lastId) },
        order: { id: 'ASC' },
        take: this.BATCH_SIZE,
      });
      if (batch.length === 0) break;
      const r = await this.processBatch(batch, now);
      total.templates += r.templates;
      total.created += r.created;
      total.repaired += r.repaired;
      lastId = batch[batch.length - 1].id;
      if (batch.length < this.BATCH_SIZE) break;
    }
    this.logger.log(
      `Recurring run: ${total.templates} templates, ${total.created} instances created, ${total.repaired} repaired`,
    );
    return total;
  }

  /** FEAT-21a: a series came back from the trash; fill its dates now. */
  @OnEvent(SERIES_RESTORED, { async: true })
  async onSeriesRestored(e: SeriesRestoredEvent): Promise<void> {
    try {
      await this.generateForTemplate(e.templateId);
    } catch (error) {
      this.logger.error(`restored series fill failed: ${msg(error)}`);
    }
  }

  /** One template only (a recurring create). */
  async generateForTemplate(templateId: number): Promise<GeneratorResult> {
    const template = await this.taskTemplateRepository.findOne({
      where: { id: templateId },
    });
    if (!template) return { templates: 0, created: 0, repaired: 0 };
    return this.processBatch([template], this.now());
  }

  private async processBatch(
    templates: TaskTemplateEntity[],
    now: Date,
  ): Promise<GeneratorResult> {
    const zones = await this.zones(templates.map((t) => t.user_id));
    const r: GeneratorResult = { templates: 0, created: 0, repaired: 0 };
    for (const template of templates) {
      try {
        const tz = zones.get(template.user_id) ?? DEFAULT_TZ;
        r.created += await this.insert(
          template,
          occurrences(template, now, tz),
        );
        r.created += await this.fillNext(template, now, tz);
        r.repaired += await this.repair(template, now, tz);
        r.templates++;
      } catch (error) {
        this.logger.error(
          `Error processing template ${template.taskTemplate_id}: ${msg(error)}`,
        );
      }
    }
    return r;
  }

  /** The owners' zones, one query per batch. An invalid stored zone is UTC. */
  private async zones(userIds: string[]): Promise<Map<string, string>> {
    const rows = await this.taskTemplateRepository.manager.query<
      { user_id: string; timeZone: string | null }[]
    >(`SELECT user_id, "timeZone" FROM users WHERE user_id = ANY($1)`, [
      [...new Set(userIds)],
    ]);
    return new Map(
      rows.map((u) => [
        u.user_id,
        isValidTimeZone(u.timeZone) ? u.timeZone : DEFAULT_TZ,
      ]),
    );
  }

  /**
   * FEAT-25: with no live copy after today (a yearly task, or its next day was
   * removed), makes the next one even when it is past the window.
   */
  private async fillNext(
    template: TaskTemplateEntity,
    now: Date,
    tz: string,
  ): Promise<number> {
    const [today, ...ahead] = windowDates(now, tz);
    const rows = await this.taskTemplateRepository.manager.query<
      { date: string; live: boolean }[]
    >(
      `SELECT to_char("occurrenceDate", 'YYYY-MM-DD') AS "date",
              "deletedAt" IS NULL AS "live"
         FROM task_instance_entity
        WHERE "templateId" = $1 AND "occurrenceDate" > $2
        ORDER BY "deletedAt" IS NULL DESC LIMIT 200`,
      [template.id, today],
    );
    if (rows.some((r) => r.live)) return 0;
    const past = new Set(ahead);
    const removed = new Set(
      rows.map((r) => r.date).filter((d) => !past.has(d)),
    );
    const next = nextBeyondWindow(template, now, tz, removed);
    return next ? this.insert(template, dueOn([next], tz)) : 0;
  }

  private async insert(
    template: TaskTemplateEntity,
    due: Occurrence[],
  ): Promise<number> {
    if (due.length === 0) return 0;
    const rows = await this.taskTemplateRepository.manager.query<unknown[]>(
      `INSERT INTO task_instance_entity
         (task_id, user_id, project_id, title, description, priority, status,
          due_date, "templateId", "occurrenceDate")
       SELECT o.task_id, $4, $5, $6, $7,
              COALESCE($11, 'Medium')::"task_instance_entity_priority_enum",
              'Pending', o.due, $8, o.occ
         FROM unnest($1::varchar[], $2::timestamp[], $3::date[])
              AS o(task_id, due, occ)
        WHERE EXISTS (SELECT 1 FROM task_template_entity tpl
                       WHERE tpl.id = $8 AND tpl."deletedAt" IS NULL
                         AND tpl.rrule IS NOT DISTINCT FROM $9
                         AND tpl.rrule_start IS NOT DISTINCT FROM $10::date)
       ON CONFLICT ("templateId", "occurrenceDate")
         WHERE "occurrenceDate" IS NOT NULL DO NOTHING
       RETURNING task_id`,
      [
        due.map(() => newGeneratedTaskId()),
        due.map((o) => utcWall(o.due)),
        due.map((o) => o.date),
        template.user_id,
        template.project_id ?? null,
        template.title,
        template.description ?? null,
        template.id,
        // A schedule changed since this template was read makes nothing here.
        template.rrule,
        template.rrule_start,
        template.priority,
      ],
    );
    return rows.length;
  }

  /**
   * Open instances the old generator made (due exactly 23:59 UTC wall time
   * on their occurrenceDate), dated in the window (today or later) -> 23:59
   * local. A no-op for UTC owners.
   */
  private async repair(
    template: TaskTemplateEntity,
    now: Date,
    tz: string,
  ): Promise<number> {
    if (tz === DEFAULT_TZ || tz === 'Etc/UTC') return 0;
    const dates = windowDates(now, tz);
    const res = await this.taskTemplateRepository.manager.query<
      [unknown[], number]
    >(
      `UPDATE task_instance_entity i
          SET due_date = w.due
         FROM unnest($2::date[], $3::timestamp[]) AS w(occ, due)
        WHERE i."templateId" = $1
          AND i."occurrenceDate" = w.occ
          AND i.status <> 'Complete'
          AND i.due_date = w.occ + time '23:59'
          AND i.due_date <> w.due`,
      [template.id, dates, dates.map((d) => utcWall(localDayEnd(d, tz)))],
    );
    return res[1] ?? 0;
  }
}
