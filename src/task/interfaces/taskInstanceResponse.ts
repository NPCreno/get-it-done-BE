import type { RepeatInfo } from '../task-series.service';
import type { CommentMention } from '../models/task-comment.entity';
import { TaskSubInstanceResponse } from './taskSubInstanceResponse';

/**
 * FEAT-09a additions on every task row (`getTasksByUser`, `getTasksByProj`,
 * `PATCH :task_id/assignee`). `user_id` is the creator.
 */
export interface TaskSharingFields {
  user_id: string;
  creator_username: string | null;
  assignee_id: string | null;
  assignee_username: string | null;
  /** The viewer may delete it: the project owner or the task's creator. */
  can_delete: boolean;
}

/** FEAT-22a: the viewer's own star, on every task row. A repeating task's star is its series'. */
export interface TaskStarFields {
  starred: boolean;
  starredAt: Date | null;
}

/** FEAT-26: the viewer's own tags (ids), in order. A repeating task's are its series'. */
export interface TaskTagFields {
  tags: string[];
}

/** FEAT-31: null with no files. `first` is the first picture. */
export interface FileSummary {
  count: number;
  images: number;
  first: string | null;
}

/** FEAT-29: the line under a task's name; null with no comments. */
export interface CommentSummary {
  count: number;
  /** By other people, since I last read them. */
  unread: number;
  /** The newest, or a new one that mentions me. `body` is its first 200 characters. */
  last: {
    id: string;
    user_id: string;
    username: string;
    body: string;
    /** FEAT-31: how many it has; `body` is empty when they are all of it. */
    files: number;
    mentions: CommentMention[];
    created_at: string;
  };
}

/** FEAT-32: the task on the other side of a link; only `id`, `done` are set when the viewer can't open it. */
export interface LinkedTask {
  /** The link's. */
  id: string;
  task_id: string | null;
  title: string | null;
  due_date: string | null;
  project_id: string | null;
  project_title: string | null;
  done: boolean;
  /** In the trash: it blocks nothing. */
  trashed: boolean;
}

/** FEAT-32: null without links. */
export interface LinkSummary {
  /** What this task comes after: the unfinished first, then the last finished. */
  after: LinkedTask[];
  /** What it comes before. */
  before: LinkedTask[];
  /** When the last one it waited for was done; null while it waits. */
  ready_at: string | null;
}

export interface TaskCommentFields {
  comments: CommentSummary | null;
  files: FileSummary | null;
  links: LinkSummary | null;
}

/** `PATCH :task_id/star`. */
export interface TaskStarResult extends TaskStarFields {
  task_id: string;
  template_id: string | null;
}

/** A row of `getTasksByProj` (raw array). */
export interface TaskProjectRow extends TaskViewerFields {
  id: string;
  task_id: string;
  title: string;
  description: string | null;
  priority: 'Low' | 'Medium' | 'High';
  status: 'Pending' | 'Complete' | 'Overdue';
  due_date: Date | null;
  /** FEAT-33: its first day, or null. */
  start_date: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  project_id: string;
  /** FEAT-15a: the board's manual order key; null until first reordered. */
  position: string | null;
  /** FEAT-15a: for a card's "done/total". */
  subInstances: TaskSubInstanceResponse[];
  /** BUG-10, `?repeats=series` only: the template's public id, else null. */
  template_id?: string | null;
  /** BUG-10, `?repeats=series` only: set on the one row of a repeating series. */
  repeat?: RepeatInfo | null;
}

/** A row of `getTasksByUser` and of the assignee route. */
export interface TaskInstanceResponse
  extends Omit<TaskProjectRow, 'project_id'> {
  project_id: string | null;
  project_title: string | null;
  project_owner_username: string | null;
  template_id: string | null;
  subInstances: TaskSubInstanceResponse[];
}

/** A row of `GET /api/tasks/starred`: `repeat` is set on a repeating series. */
export interface StarredTaskRow extends TaskInstanceResponse {
  repeat: RepeatInfo | null;
}

/** What a row says about its viewer: sharing (FEAT-09a), my star (FEAT-22a), my tags (FEAT-26) and its comments (FEAT-29). */
export type TaskViewerFields = TaskSharingFields &
  TaskStarFields &
  TaskTagFields &
  TaskCommentFields;
