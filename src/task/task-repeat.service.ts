import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import {
  addDays,
  CalendarDate,
  localDate,
  localDayEnd,
} from 'src/common/local-time';
import { lockBoards } from './board-lock';
import { TaskTemplateEntity } from './models/taskTemplate.entity';
import {
  Schedule,
  scheduleColumns,
  ScheduleColumns,
  scheduleOf,
} from './recurrence-dates';
import { formatRule, parseRule, repeatDates, RepeatRule } from './repeat-rule';
import { TaskAccessService } from './task-access.service';
import { TaskAssignService } from './task-assign.service';
import { recordActivity } from './task-activity';
import { marksToSeries, marksToTask } from './task-marks';
import { newTaskTemplateId } from './task-ids';
import { TaskGeneratorService } from './taskGenerator.service';
import { zoneFor } from './user-zone';

const { messages } = API_CONTRACT.repeat;

/** `GET` and `PATCH /tasks/:task_id/repeat`. */
export interface TaskRepeat {
  /** Null when the task doesn't repeat; then rrule and start are null too. */
  template_id: string | null;
  rrule: string | null;
  start: CalendarDate | null;
  /** The local date of the copy asked about: its due date read in the owner's zone, not the device's. */
  date: CalendarDate | null;
  /** Copies done so far. */
  done: number;
  /** Those that count towards an "after N times" rule. */
  counted: number;
  /** The earliest date a changed schedule can start: tomorrow once today's is done. */
  min_start: CalendarDate;
  /** The task's creator or the project owner. */
  can_edit: boolean;
}

interface Copy {
  task_id: string;
  status: string;
  /** Local calendar date; null on a one-off task. */
  date: CalendarDate | null;
  due_date: Date | null;
}

interface Context {
  creatorId: string;
  projectId: string | null;
  canEdit: boolean;
  tz: string;
  today: CalendarDate;
  task: Copy;
  template: TaskTemplateEntity | null;
  schedule: Schedule | null;
}

const utcWall = (d: Date) => d.toISOString().slice(0, 23);
const later = (a: CalendarDate, b: CalendarDate) => (a > b ? a : b);

const COPY = `t."task_id", t."status"::text AS "status",
  to_char(t."occurrenceDate", 'YYYY-MM-DD') AS "date",
  t."due_date" AT TIME ZONE 'UTC' AS "due_date"`;

/**
 * FEAT-25: reads and changes how a task repeats. A change is for the days
 * ahead only: copies before the new start, and done ones, stay as they are.
 */
@Injectable()
export class TaskRepeatService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly assign: TaskAssignService,
    private readonly generator: TaskGeneratorService,
  ) {}

  /** The template columns of a new repeating task. */
  async columnsFor(
    userId: string,
    repeat: { rrule: string; start: string },
  ): Promise<ScheduleColumns> {
    const tz = await zoneFor(this.dataSource.manager, userId);
    const rule = this.read(repeat.rrule);
    const start = later(repeat.start, localDate(this.generator.now(), tz));
    this.firstDate({ rule, start, used: 0 });
    return scheduleColumns({ rule, start, used: 0 }, tz);
  }

  async get(taskId: string, userId: string): Promise<TaskRepeat> {
    const m = this.dataSource.manager;
    return this.describe(m, await this.load(m, taskId, userId));
  }

  async set(
    taskId: string,
    userId: string,
    change: { rrule: string | null; start?: string },
  ): Promise<TaskRepeat> {
    const { projectId, templateId } = await this.dataSource.transaction(
      async (m) => {
        const c = await this.load(m, taskId, userId, { lock: true });
        if (!c.canEdit) throw new ForbiddenException(messages.forbidden);
        let template: number | null = null;
        if (change.rrule === null) await this.stop(m, c);
        else {
          const rule = this.read(change.rrule);
          const start = change.start ?? c.today;
          template = c.template
            ? await this.reschedule(m, c, c.template, rule, start)
            : await this.begin(m, c, rule, start);
        }
        const from = c.schedule && formatRule(c.schedule.rule);
        const on = template === null ? { taskId } : { templateId: template };
        const edit = { kind: 'repeat', from, to: change.rrule } as const;
        if (from !== change.rrule) await recordActivity(m, on, userId, edit);
        return { projectId: c.projectId, templateId: template };
      },
    );
    if (templateId !== null)
      await this.generator.generateForTemplate(templateId);
    this.assign.tasksChanged(projectId, userId);
    return this.get(taskId, userId).catch((e) => {
      // Lowering "after N times" to what is done removes the copy edited here.
      if (templateId === null) throw e;
      return this.ended(templateId);
    });
  }

  // ------------------------------------------------------------- reading

  private read(rrule: string): RepeatRule {
    const rule = parseRule(rrule);
    if (!rule) throw new BadRequestException(messages.badRule);
    return rule;
  }

  /** The first date, or 400 when the rule ends before it has one. */
  private firstDate(s: Schedule): CalendarDate {
    const [first] = repeatDates(s.rule, s.start, { limit: 1, used: s.used });
    if (!first) throw new BadRequestException(messages.noDates);
    return first;
  }

  private async load(
    m: EntityManager,
    taskId: string,
    userId: string,
    opts: { lock?: boolean } = {},
  ): Promise<Context> {
    const a = await this.access.assertCanUseTask(taskId, userId, {
      manager: m,
    });
    if (opts.lock) await lockBoards(m, [a.project_id]);
    const [row]: (Copy & { templateId: number | null })[] = await m.query(
      `SELECT ${COPY}, t."templateId" FROM "task_instance_entity" t
        WHERE t."task_id" = $1 ${opts.lock ? 'FOR UPDATE' : ''}`,
      [taskId],
    );
    const template =
      row.templateId === null
        ? null
        : await m.findOne(TaskTemplateEntity, {
            where: { id: row.templateId },
            ...(opts.lock ? { lock: { mode: 'pessimistic_write' } } : {}),
          });
    const tz = await zoneFor(m, template?.user_id ?? a.creator_id);
    return {
      creatorId: a.creator_id,
      projectId: a.project_id,
      canEdit: a.canDelete,
      tz,
      today: localDate(this.generator.now(), tz),
      task: row,
      template,
      schedule: template && scheduleOf(template, tz),
    };
  }

  private async describe(m: EntityManager, c: Context): Promise<TaskRepeat> {
    if (!c.template || !c.schedule)
      return {
        template_id: null,
        rrule: null,
        start: null,
        date: null,
        done: 0,
        counted: 0,
        min_start: c.today,
        can_edit: c.canEdit,
      };
    const done = await this.doneDates(m, c.template.id);
    return {
      template_id: c.template.taskTemplate_id,
      rrule: formatRule(c.schedule.rule),
      start: c.schedule.start,
      date: c.task.date,
      done: done.length,
      counted: countedOf(c.schedule, done),
      min_start: done.includes(c.today) ? addDays(c.today, 1) : c.today,
      can_edit: c.canEdit,
    };
  }

  /** The answer when the edited copy went with the rest of the schedule. */
  private async ended(templateId: number): Promise<TaskRepeat> {
    const m = this.dataSource.manager;
    const template = await m.findOneByOrFail(TaskTemplateEntity, {
      id: templateId,
    });
    const tz = await zoneFor(m, template.user_id);
    return this.describe(m, {
      creatorId: template.user_id,
      projectId: template.project_id,
      canEdit: true,
      tz,
      today: localDate(this.generator.now(), tz),
      task: { task_id: '', status: '', date: null, due_date: null },
      template,
      schedule: scheduleOf(template, tz),
    });
  }

  private async doneDates(
    m: EntityManager,
    templateId: number,
  ): Promise<CalendarDate[]> {
    const rows: { date: CalendarDate }[] = await m.query(
      `SELECT to_char("occurrenceDate", 'YYYY-MM-DD') AS "date"
         FROM "task_instance_entity"
        WHERE "templateId" = $1 AND "status" = 'Complete'
          AND "deletedAt" IS NULL AND "occurrenceDate" IS NOT NULL`,
      [templateId],
    );
    return rows.map((r) => r.date);
  }

  // ------------------------------------------------------------- writing

  /** A one-off task starts repeating; it becomes the first copy. */
  private async begin(
    m: EntityManager,
    c: Context,
    rule: RepeatRule,
    from: CalendarDate,
  ): Promise<number> {
    if (c.task.status === 'Complete')
      throw new BadRequestException(messages.taskDone);
    const s: Schedule = { rule, start: later(from, c.today), used: 0 };
    const first = this.firstDate(s);
    const [task]: {
      title: string;
      description: string | null;
      priority: TaskTemplateEntity['priority'];
    }[] = await m.query(
      `SELECT "title", "description", "priority"::text AS "priority"
         FROM "task_instance_entity" WHERE "task_id" = $1`,
      [c.task.task_id],
    );
    const template = await m.save(
      m.create(TaskTemplateEntity, {
        taskTemplate_id: newTaskTemplateId(),
        user_id: c.creatorId,
        project_id: c.projectId ?? undefined,
        title: task.title,
        description: task.description ?? undefined,
        priority: task.priority,
        ...scheduleColumns(s, c.tz),
      } as Partial<TaskTemplateEntity>),
    );
    // Each repeat starts unassigned, so the first one does too.
    await m.query(
      `UPDATE "task_instance_entity"
          SET "templateId" = $2, "assignee_id" = NULL WHERE "task_id" = $1`,
      [c.task.task_id, template.id],
    );
    // A repeating task is starred and tagged as a series.
    await marksToSeries(m, c.task.task_id, template.id);
    await this.place(m, c, first);
    return template.id;
  }

  /** A new schedule from `from` on (not before today, or a done today). */
  private async reschedule(
    m: EntityManager,
    c: Context,
    template: TaskTemplateEntity,
    rule: RepeatRule,
    from: CalendarDate,
  ): Promise<number> {
    const old = c.schedule;
    const done = await this.doneDates(m, template.id);
    const min = done.includes(c.today) ? addDays(c.today, 1) : c.today;
    const start = later(from, min);
    if (old && old.start === start && formatRule(old.rule) === formatRule(rule))
      return template.id;
    // An "after N times" rule that is changed keeps its count so far.
    const counts = rule.end.kind === 'count' && old?.rule.end.kind === 'count';
    const used = counts
      ? countedOf(
          old,
          done.filter((d) => d < start),
        )
      : 0;
    const s: Schedule = { rule, start, used };
    if (rule.end.kind !== 'count') this.firstDate(s);
    await m.update(
      TaskTemplateEntity,
      { id: template.id },
      scheduleColumns(s, c.tz),
    );

    // Days the user removed no longer hold their date under a new schedule.
    await m.query(
      `UPDATE "task_instance_entity" SET "occurrenceDate" = NULL
        WHERE "templateId" = $1 AND "deletedAt" IS NOT NULL
          AND "occurrenceDate" >= $2`,
      [template.id, start],
    );
    // From the edited copy on: moving it later leaves none in the gap.
    const edited = later(c.task.date ?? min, min);
    const open: Copy[] = await m.query(
      `SELECT ${COPY} FROM "task_instance_entity" t
        WHERE t."templateId" = $1 AND t."deletedAt" IS NULL
          AND t."status" <> 'Complete' AND t."occurrenceDate" >= $2`,
      [template.id, edited < start ? edited : start],
    );
    // The copy being edited moves to the first new date and keeps its edits
    // and subtasks; a missed or done one stays where it is.
    const moves =
      c.task.status !== 'Complete' &&
      (c.task.date === null || c.task.date >= c.today);
    const taken = new Set(done);
    const target = moves
      ? repeatDates(rule, start, { limit: taken.size + 1, used }).find(
          (d) => !taken.has(d),
        )
      : undefined;
    const last = open.reduce((max, o) => later(max, o.date!), start);
    const dates = new Set(repeatDates(rule, start, { to: last, used }));
    const remove = open.filter((o) =>
      o.task_id === c.task.task_id
        ? moves && !target
        : !dates.has(o.date!) || o.date === target,
    );
    const ids = remove.map((o) => o.task_id);
    if (moves && !target && !ids.includes(c.task.task_id))
      ids.push(c.task.task_id);
    await this.remove(m, ids);
    if (target) await this.place(m, c, target);
    return template.id;
  }

  /** Stops repeating: this copy becomes a one-off task, done ones stay. */
  private async stop(m: EntityManager, c: Context): Promise<void> {
    if (!c.template) return;
    const open: { task_id: string }[] = await m.query(
      `SELECT "task_id" FROM "task_instance_entity"
        WHERE "templateId" = $1 AND "deletedAt" IS NULL
          AND "status" <> 'Complete' AND "task_id" <> $2`,
      [c.template.id, c.task.task_id],
    );
    await this.remove(
      m,
      open.map((o) => o.task_id),
    );
    await m.query(
      `UPDATE "task_instance_entity"
          SET "templateId" = NULL,
              "occurrenceDate" = CASE WHEN "task_id" = $2 THEN NULL
                                      ELSE "occurrenceDate" END
        WHERE "templateId" = $1 AND "deletedAt" IS NULL`,
      [c.template.id, c.task.task_id],
    );
    await marksToTask(m, c.template.id, c.task.task_id);
    await m.softDelete(TaskTemplateEntity, { id: c.template.id });
  }

  /** Puts the edited copy on `date`; a time picked for that day is kept. */
  private async place(m: EntityManager, c: Context, date: CalendarDate) {
    const due = c.task.due_date;
    const keep = due !== null && localDate(due, c.tz) === date;
    await m.query(
      `UPDATE "task_instance_entity"
          SET "occurrenceDate" = $2, "due_date" = $3 WHERE "task_id" = $1`,
      [c.task.task_id, date, utcWall(keep ? due : localDayEnd(date, c.tz))],
    );
  }

  /** Hides open copies the new schedule has no place for, and frees their dates. */
  private async remove(m: EntityManager, taskIds: string[]) {
    if (taskIds.length === 0) return;
    await m.query(
      `UPDATE "task_instance_entity"
          SET "deletedAt" = now() AT TIME ZONE 'UTC', "occurrenceDate" = NULL
        WHERE "task_id" = ANY($1)`,
      [taskIds],
    );
  }
}

/** Times of a COUNT rule used so far, given the dates of the done copies. */
export const countedOf = (s: Schedule, done: CalendarDate[]) =>
  s.used + done.filter((d) => d >= s.start).length;
