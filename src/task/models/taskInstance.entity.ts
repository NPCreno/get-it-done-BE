// task-instance.entity.ts
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { TaskTemplateEntity } from './taskTemplate.entity';
import { ProjectEntity } from 'src/projects/models/projects.entity';
import { UserEntity } from 'src/user/models/user.entity';
import { TaskSubInstanceEntity } from './taskSubInstance.entity';

/**
 * FEAT-09a indexes, created by migration SharedTasks only (TypeORM cannot
 * declare an expression index; the partial one would show as drift):
 * `idx_task_responsible` on `(COALESCE(assignee_id, user_id))` and
 * `idx_task_assignee` on `(assignee_id) WHERE assignee_id IS NOT NULL`.
 */
@Entity()
@Index('idx_task_responsible', { synchronize: false })
@Index('idx_task_assignee', { synchronize: false })
@Index('IDX_task_project_completed', ['project', 'completedAt'])
@Index('IDX_task_project_position', ['project', 'position'])
@Index('IDX_task_instance_trash', ['trash_id'])
/**
 * BUG-09a: one generated instance per template and local date. Soft-deleted
 * rows count too, so a deleted occurrence is never recreated. Rows without a
 * date (one-off tasks, pre-migration duplicates) are not constrained.
 */
@Index('UQ_task_template_occurrence', ['template', 'occurrenceDate'], {
  unique: true,
  where: '"occurrenceDate" IS NOT NULL',
})
export class TaskInstanceEntity {
  /**
   * uuid, as production has always had it (OPS-04). Nothing joins on it:
   * sub-tasks and every route use `task_id`.
   */
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ unique: true })
  task_id!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', referencedColumnName: 'user_id' })
  user!: UserEntity;

  /**
   * FEAT-09a: who the task is assigned to (the project owner or a member), or
   * null. `user` stays the creator. Responsible = COALESCE(assignee, creator).
   */
  @ManyToOne(() => UserEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'assignee_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_task_assignee',
  })
  assignee!: UserEntity | null;

  @Column({ type: 'varchar', nullable: true })
  assignee_id!: string | null;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'project_id', referencedColumnName: 'project_id' })
  project!: ProjectEntity;

  @OneToMany('TaskSubInstanceEntity', 'instance', {
    nullable: true,
  })
  subInstances!: TaskSubInstanceEntity[];

  @Column()
  title!: string;

  @Column({ nullable: true })
  description!: string;

  @Column({
    type: 'enum',
    enum: ['Low', 'Medium', 'High'],
  })
  priority!: 'Low' | 'Medium' | 'High';

  @Column({
    type: 'enum',
    enum: ['Pending', 'Complete', 'Overdue'],
  })
  status!: 'Pending' | 'Complete' | 'Overdue';

  @Column({ type: 'timestamp', nullable: true })
  due_date!: Date;

  /**
   * FEAT-33: the day work on it starts, as local midnight; only with a due
   * date, never after it. Null: one day, the due date (task-dates.ts).
   */
  @Column({ type: 'timestamp', nullable: true })
  start_date!: Date | null;

  /**
   * R3a: when the task last became Complete; null while it is not Complete.
   * Every status write keeps it in step (TaskStatusService, TaskService
   * create and updateOne). The streak, trend and heat map still read
   * `updatedAt` (roadmap Phase 4 switches them).
   */
  @Column({ type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  /**
   * BUG-09a: the local calendar date (owner's zone) a generated instance is
   * for, `yyyy-mm-dd`; null for one-off tasks. Hidden from entity reads so
   * task responses do not change.
   */
  @Column({ type: 'date', nullable: true, select: false })
  occurrenceDate!: string | null;

  /**
   * FEAT-15a: manual order on the project's board, a fractional key
   * (`src/task/position-key.ts`), byte order (COLLATE "C"). Null until the
   * board is first reordered; nulls sort first, newest first (a new task
   * shows at the top). PATCH /api/tasks/:task_id/position writes it; a
   * project change outside the board (MCP update_task) clears it.
   */
  @Column({ type: 'varchar', nullable: true, collation: 'C' })
  position!: string | null;

  @ManyToOne(() => TaskTemplateEntity, (template) => template.instances, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  template!: TaskTemplateEntity | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt!: Date;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  deletedAt!: Date;

  /**
   * FEAT-21a: the trash entry this row was deleted with (null for a live row
   * and for a skipped repeating day). Hidden from reads.
   */
  @Column({ type: 'uuid', nullable: true, select: false })
  trash_id!: string | null;
}
