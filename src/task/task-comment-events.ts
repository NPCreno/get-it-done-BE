/**
 * FEAT-29: the comments of a task in a shared project changed. Emitted after
 * the commit; NotificationsService sends a small SSE event to everyone else on
 * the project. No text and no counts: the FE refetches.
 */
export const TASK_COMMENTS_CHANGED = 'task.comments.changed';

export interface TaskCommentsChangedEvent {
  projectId: string;
  actorId: string;
  taskId: string;
  /** The series' public id, when the task repeats. */
  templateId: string | null;
}
