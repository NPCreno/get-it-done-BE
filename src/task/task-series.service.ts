import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { addDays, localDate } from 'src/common/local-time';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { MISSED_DAYS, Occurrence, pickSeries, SeriesPick } from './task-series';
import { zoneFor } from './user-zone';

/** BUG-10: the `repeat` field of a series row (`getTasksByProj?repeats=series`). */
export interface RepeatInfo {
  /** The template's public id (`taskTemplate_id`), for "This and every repeat". */
  template_id: string;
  every: 'Day' | 'Week' | 'Month';
  /** Week: the weekday names (`Monday`...), else null. */
  days: string[] | null;
  /** Month: the start date's local day of the month (1-31), else null. */
  month_day: number | null;
  occurrence_date: string;
  due_today: boolean;
  done_today: boolean;
  next_date: string | null;
  missed: { task_id: string; date: string }[];
}

interface TemplateRow {
  id: number;
  taskTemplate_id: string;
  repeat_every: 'Day' | 'Week' | 'Month';
  repeat_days: string | null;
  month_day: number;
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
    if (picks.length === 0) return [];
    const tpls: TemplateRow[] = await this.tasks.query(
      `SELECT tpl."id", tpl."taskTemplate_id", tpl."repeat_every"::text AS "repeat_every",
              tpl."repeat_days",
              extract(day FROM (tpl."start_date" AT TIME ZONE 'UTC' AT TIME ZONE $2))::int AS "month_day"
         FROM "task_template_entity" tpl WHERE tpl."id" = ANY($1)`,
      [picks.map((p) => p.template), zone],
    );
    const byId = new Map(tpls.map((t) => [Number(t.id), t]));
    return picks.flatMap((pick) => {
      const t = byId.get(pick.template);
      if (!t) return [];
      const days = t.repeat_days
        ? t.repeat_days
            .split(',')
            .map((d) => d.trim())
            .filter(Boolean)
        : [];
      const repeat: RepeatInfo = {
        template_id: t.taskTemplate_id,
        every: t.repeat_every,
        days: t.repeat_every === 'Week' ? days : null,
        month_day: t.repeat_every === 'Month' ? Number(t.month_day) : null,
        occurrence_date: pick.occurrence_date,
        due_today: pick.due_today,
        done_today: pick.done_today,
        next_date: pick.next_date,
        missed: pick.missed,
      };
      return [{ pick, repeat }];
    });
  }
}
