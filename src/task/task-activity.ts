import { EntityManager } from 'typeorm';

/**
 * FEAT-29: what happened to a task, for its timeline. Plain functions over the
 * caller's transaction: a snapshot before the write, the differences after it.
 */

export type ActivityKind =
  | 'title'
  | 'priority'
  | 'due'
  | 'assignee'
  | 'project'
  | 'status'
  | 'repeat';

/** A change taken back (or changed again) this soon is not a second line. */
const SAME_CHANGE = `interval '2 minutes'`;

interface Snapshot {
  title: string;
  priority: string;
  status: string;
  due: string | null;
  assignee: { user_id: string; username: string } | null;
  project: { project_id: string; title: string } | null;
}

export async function snapshotTask(
  m: EntityManager,
  taskId: string,
): Promise<Snapshot | null> {
  const rows: Snapshot[] = await m.query(
    `SELECT t."title", t."priority"::text AS "priority",
            CASE WHEN t."status" = 'Complete' THEN 'Complete' ELSE 'Pending' END AS "status",
            to_char(t."due_date", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "due",
            CASE WHEN a."user_id" IS NULL THEN NULL ELSE
              json_build_object('user_id', a."user_id", 'username', a."username") END AS "assignee",
            CASE WHEN p."project_id" IS NULL THEN NULL ELSE
              json_build_object('project_id', p."project_id", 'title', p."title") END AS "project"
       FROM "task_instance_entity" t
       LEFT JOIN "users" a ON a."user_id" = t."assignee_id"
       LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
      WHERE t."task_id" = $1`,
    [taskId],
  );
  return rows[0] ?? null;
}

/** What differs between two snapshots, in the order the lines are shown. Pure. */
export function changesBetween(
  a: Snapshot,
  b: Snapshot,
): { kind: ActivityKind; from: unknown; to: unknown }[] {
  const out: { kind: ActivityKind; from: unknown; to: unknown }[] = [];
  for (const kind of ['title', 'priority', 'due'] as const)
    if (a[kind] !== b[kind]) out.push({ kind, from: a[kind], to: b[kind] });
  const moved = a.project?.project_id !== b.project?.project_id;
  if (moved) out.push({ kind: 'project', from: a.project, to: b.project });
  // A move clears the assignee by itself: that is not a line of its own.
  if (!moved && a.assignee?.user_id !== b.assignee?.user_id)
    out.push({ kind: 'assignee', from: a.assignee, to: b.assignee });
  if (a.status !== b.status)
    out.push({ kind: 'status', from: a.status, to: b.status });
  return out;
}

/** After the write, in the same transaction: a line per change. */
export async function recordTaskChanges(
  m: EntityManager,
  taskId: string,
  userId: string,
  before: Snapshot | null,
): Promise<void> {
  const after = before && (await snapshotTask(m, taskId));
  if (!before || !after) return;
  for (const c of changesBetween(before, after))
    await recordActivity(m, { taskId }, userId, c);
}

export async function recordActivity(
  m: EntityManager,
  target: { taskId: string } | { templateId: number },
  userId: string,
  change: { kind: ActivityKind; from: unknown; to: unknown },
): Promise<void> {
  const [column, id] =
    'taskId' in target
      ? (['task_id', target.taskId] as const)
      : (['template_id', target.templateId] as const);
  const json = (v: unknown) => (v == null ? null : JSON.stringify(v));
  // The same person's last line, when it is this same kind of change just now.
  const [last]: { id: string; same: boolean }[] = await m.query(
    `SELECT l."id", l."from" IS NOT DISTINCT FROM $4::jsonb AS "same"
       FROM (SELECT * FROM "task_activity" WHERE "${column}" = $1
              ORDER BY "created_at" DESC, "id" DESC LIMIT 1) l
      WHERE l."user_id" = $2 AND l."kind" = $3
        AND l."created_at" > now() - ${SAME_CHANGE}`,
    [id, userId, change.kind, json(change.to)],
  );
  if (last?.same)
    await m.query(`DELETE FROM "task_activity" WHERE "id" = $1`, [last.id]);
  else if (last)
    await m.query(
      `UPDATE "task_activity" SET "to" = $2::jsonb, "created_at" = now() WHERE "id" = $1`,
      [last.id, json(change.to)],
    );
  else
    await m.query(
      `INSERT INTO "task_activity" ("${column}", "user_id", "kind", "from", "to", "created_at")
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, clock_timestamp())`,
      [id, userId, change.kind, json(change.from), json(change.to)],
    );
}
