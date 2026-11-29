/**
 * R3a: `task_instance_entity.completedAt` follows the status on every write.
 * Complete -> when it became Complete; anything else -> null. The status
 * writers are TaskStatusService.updateTaskStatus (REST status route, MCP
 * set_task_status), TaskService.updateOne (REST PATCH body; MCP update_task
 * never sends a status) and TaskService.create (REST, MCP create_task).
 * Recurring instances (TaskGeneratorService) start Pending, so null.
 */
export type TaskStatusValue = 'Pending' | 'Complete' | 'Overdue';

/** completedAt for a task created with this status. */
export function completedAtOnCreate(
  status: string | undefined,
  now: Date = new Date(),
): Date | null {
  return status === 'Complete' ? now : null;
}

/**
 * The SET expression for an UPDATE that writes `status`. Fixed SQL (no
 * input is interpolated). A row that was already Complete keeps its time;
 * a row becoming Complete gets now(); any other status clears it. Column
 * references in SET read the row before the update.
 */
export function completedAtSetSql(status: string): string {
  return status === 'Complete'
    ? `COALESCE(CASE WHEN "status" = 'Complete' THEN "completedAt" END, now())`
    : 'NULL';
}
