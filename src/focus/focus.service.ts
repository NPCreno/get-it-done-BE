import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TaskAccessService } from 'src/task/task-access.service';
import { CreateFocusSessionDto } from './dto/create-focus-session.dto';
import { NotificationScheduleService } from 'src/notifications/schedule/notification-schedule.service';

/** API_CONTRACT.focus.fields.session */
export interface FocusSessionOut {
  id: string;
  clientId: string;
  minutes: number;
  taskId: string | null;
  projectId: string | null;
  endedAt: Date;
}

interface Row {
  id: string;
  client_id: string;
  minutes: number;
  task_id: string | null;
  project_id: string | null;
  ended_at: Date;
}

const RETURNING = `"id", "client_id", "minutes", "task_id", "project_id", "ended_at"`;

const toOut = (r: Row): FocusSessionOut => ({
  id: r.id,
  clientId: r.client_id,
  minutes: Number(r.minutes),
  taskId: r.task_id,
  projectId: r.project_id,
  endedAt: r.ended_at,
});

/**
 * R3a focus sessions. Idempotent on (user, clientId): a repeat returns the
 * stored row and stores nothing (the first answer wins, whatever the repeat
 * body says). With a task: the caller must be able to see it (the same 404
 * as a missing task otherwise), and the project is the task's, never the
 * body's.
 */
@Injectable()
export class FocusService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly schedule: NotificationScheduleService,
  ) {}

  async record(
    userId: string,
    dto: CreateFocusSessionDto,
  ): Promise<{ created: boolean; session: FocusSessionOut }> {
    const existing = await this.find(userId, dto.clientId);
    if (existing) return { created: false, session: existing };

    let taskId: string | null = null;
    let projectId: string | null = null;
    if (dto.taskId !== undefined) {
      const task = await this.access.assertCanUseTask(dto.taskId, userId);
      taskId = task.task_id;
      projectId = task.project_id;
    }
    const rows: Row[] = await this.dataSource.query(
      `INSERT INTO "focus_session_entity"
         ("user_id", "client_id", "task_id", "project_id", "started_at", "ended_at", "minutes")
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT ("user_id", "client_id") DO NOTHING
       RETURNING ${RETURNING}`,
      [
        userId,
        dto.clientId,
        taskId,
        projectId,
        dto.startedAt,
        dto.endedAt,
        dto.minutes,
      ],
    );
    if (rows.length > 0) {
      const session = toOut(rows[0]);
      // R4a: "Focus session finished", for a new session only (never throws).
      await this.schedule.focusFinished(userId, session);
      return { created: true, session };
    }
    // A concurrent repeat stored it first.
    const raced = await this.find(userId, dto.clientId);
    return { created: false, session: raced! };
  }

  private async find(
    userId: string,
    clientId: string,
  ): Promise<FocusSessionOut | null> {
    const rows: Row[] = await this.dataSource.query(
      `SELECT ${RETURNING} FROM "focus_session_entity"
        WHERE "user_id" = $1 AND "client_id" = $2`,
      [userId, clientId],
    );
    return rows.length > 0 ? toOut(rows[0]) : null;
  }
}
