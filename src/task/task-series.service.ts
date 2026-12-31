import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { addDays, localDate } from 'src/common/local-time';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { MISSED_DAYS, Occurrence, pickSeries, SeriesPick } from './task-series';
import { scheduleOf } from './recurrence-dates';
import { formatRule } from './repeat-rule';
import { zoneFor } from './user-zone';

/** BUG-10: the `repeat` field of a series row (`getTasksByProj?repeats=series`). */
export interface RepeatInfo {
  /** The template's public id (`taskTemplate_id`), for "This and every repeat". */
  template_id: string;
  every: 'Day' | 'Week' | 'Month';
  /** Week: the weekday names (`Monday`...), else null. */
  days: string[] | null;
  /** Month: the day of the month (1-31), else null. */
  month_day: number | null;
  occurrence_date: string;
  due_today: boolean;
  done_today: boolean;
  next_date: string | null;
  missed: { task_id: string; date: string }[];
  /** FEAT-25: the whole rule (`every`, `days`, `month_day` are its nearest old words). */
  rrule: string | null;
  /** FEAT-25: "3 of 6" of a rule that ends after N times, else null. */
  progress: { done: number; total: number } | null;
}

/** SQL: how many of the template's copies are done, from its rule's start on. */
const DONE = `(SELECT count(*)::int FROM "task_instance_entity" d
   WHERE d."templateId" = tpl."id" AND d."deletedAt" IS NULL
     AND d."status" = 'Complete' AND d."occurrenceDate" >= tpl."rrule_start")`;

interface TemplateRow {
  id: number;
  taskTemplate_id: string;
  repeat_every: 'Day' | 'Week' | 'Month';
  repeat_days: string | null;
  start_date: Date;
  end_date: Date | null;
  rrule: string | null;
  rrule_start: string | null;
  count_before: number;
  /** Done copies from the rule's start on. */
  done: number;
}

/**
 * SQL for direction B: a project's recurring copies, one pick per live
 * template (`pickSeries`), dated in the viewer's zone. Copies of a deleted
 * template are plain history and stay ordinary rows.
 */
@Injectable()
export class TaskSeriesService {
  constructor(
    @InjectRepository(TaskInstanceEntity)
    private readonly tasks: Repository<TaskInstanceEntity>,
  ) {}

  /** The clock; tests pin it. */
  now(): Date {
    return new Date();
  }

  /** SQL condition: the row is a copy of a live template. */
  static liveCopy(alias: string): string {
    return `EXISTS (SELECT 1 FROM "task_template_entity" tpl_live
                     WHERE tpl_live."id" = "${alias}"."templateId"
                       AND tpl_live."deletedAt" IS NULL)`;
  }

  /**
   * One pick per live series, with its repeat info: the project's (`scope` is
   * its id) or the given templates' (their integer ids).
   */
  async picks(
    scope: string | number[],
    viewerId: string,
    tz?: string,
  ): Promise<{ pick: SeriesPick; repeat: RepeatInfo }[]> {
    const zone = await zoneFor(this.tasks.manager, viewerId, tz);
    const today = localDate(this.now(), zone);
    const where =
      typeof scope === 'string'
        ? 't."project_id" = $1'
        : 't."templateId" = ANY($1)';
    const occ: Occurrence[] = await this.tasks.query(
      `SELECT * FROM (
         SELECT t."task_id", t."templateId" AS "template", t."status"::text AS "status",
                to_char(COALESCE(t."occurrenceDate",
                  (t."due_date" AT TIME ZONE 'UTC' AT TIME ZONE $2)::date),
                  'YYYY-MM-DD') AS "date"
           FROM "task_instance_entity" t
           JOIN "task_template_entity" tpl
             ON tpl."id" = t."templateId" AND tpl."deletedAt" IS NULL
          WHERE ${where} AND t."deletedAt" IS NULL
            AND (t."occurrenceDate" IS NOT NULL OR t."due_date" IS NOT NULL)
       ) o WHERE o."date" >= $3`,
      [scope, zone, addDays(today, -MISSED_DAYS)],
    );
    const picks = pickSeries(
      occ.map((o) => ({ ...o, template: Number(o.template) })),
      today,
    );
    if (typeof scope === 'string')
      picks.push(...(await this.finished(scope, picks, zone)));
    if (picks.length === 0) return [];
    const tpls: TemplateRow[] = await this.tasks.query(
      `SELECT tpl."id", tpl."taskTemplate_id", tpl."repeat_every"::text AS "repeat_every",
              tpl."repeat_days", tpl."start_date", tpl."end_date", tpl."rrule",
              to_char(tpl."rrule_start", 'YYYY-MM-DD') AS "rrule_start",
              tpl."count_before", ${DONE} AS "done"
         FROM "task_template_entity" tpl WHERE tpl."id" = ANY($1)`,
      [picks.map((p) => p.template)],
    );
    const byId = new Map(tpls.map((t) => [Number(t.id), t]));
    return picks.flatMap((pick) => {
      const t = byId.get(pick.template);
      if (!t) return [];
      const days = (t.repeat_days ?? '')
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);
      const rule = scheduleOf({ ...t, repeat_days: days }, zone)?.rule;
      const total = rule?.end.kind === 'count' ? rule.end.count : null;
      const repeat: RepeatInfo = {
        template_id: t.taskTemplate_id,
        every: t.repeat_every,
        days: t.repeat_every === 'Week' ? days : null,
        month_day:
          rule?.freq === 'month' && rule.on === 'day' ? rule.day : null,
        occurrence_date: pick.occurrence_date,
        due_today: pick.due_today,
        done_today: pick.done_today,
        next_date: pick.next_date,
        missed: pick.missed,
        rrule: rule ? formatRule(rule) : null,
        progress:
          total === null ? null : { done: t.count_before + t.done, total },
      };
      return [{ pick, repeat }];
    });
  }

  /**
   * FEAT-25: the project's series whose N times are all done and that have
   * nothing left to show: their last done copy, so the page can list them as
   * finished.
   */
  private async finished(
    projectId: string,
    shown: SeriesPick[],
    zone: string,
  ): Promise<SeriesPick[]> {
    const rows: { template: number; task_id: string; date: string }[] =
      await this.tasks.query(
        `SELECT tpl."id" AS "template", last."task_id", last."date"
           FROM "task_template_entity" tpl
           JOIN LATERAL (
             SELECT t."task_id",
                    to_char(COALESCE(t."occurrenceDate",
                      (t."due_date" AT TIME ZONE 'UTC' AT TIME ZONE $3)::date),
                      'YYYY-MM-DD') AS "date"
               FROM "task_instance_entity" t
              WHERE t."templateId" = tpl."id" AND t."deletedAt" IS NULL
                AND t."status" = 'Complete' AND t."project_id" = $1
              ORDER BY t."occurrenceDate" DESC NULLS LAST LIMIT 1) last ON true
          WHERE tpl."project_id" = $1 AND tpl."deletedAt" IS NULL
            AND tpl."id" <> ALL($2)
            AND substring(tpl."rrule" from 'COUNT=([0-9]+)')::int
                <= tpl."count_before" + ${DONE}`,
        [projectId, shown.map((p) => p.template), zone],
      );
    return rows.map((r) => ({
      template: Number(r.template),
      task_id: r.task_id,
      occurrence_date: r.date,
      due_today: false,
      done_today: false,
      next_date: null,
      missed: [],
    }));
  }
}
