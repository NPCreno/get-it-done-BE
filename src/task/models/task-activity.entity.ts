import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';
import { TaskInstanceEntity } from './taskInstance.entity';
import { TaskTemplateEntity } from './taskTemplate.entity';

/**
 * FEAT-29: one change to a task (or to how a series repeats), shown in its
 * timeline. Written by task-activity.ts. Names match migration
 * 1765700000000-TaskComments.
 */
@Entity('task_activity')
@Index('IDX_task_activity_task', ['task_id', 'created_at'])
@Index('IDX_task_activity_template', ['template_id', 'created_at'])
@Check('CHK_task_activity_target', `num_nonnulls("task_id", "template_id") = 1`)
export class TaskActivityEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_task_activity',
  })
  id!: string;

  @Column({ type: 'varchar', nullable: true })
  task_id!: string | null;

  @Column({ type: 'int', nullable: true })
  template_id!: number | null;

  /** Who did it; null once their account is gone. */
  @Column({ type: 'varchar', nullable: true })
  user_id!: string | null;

  @Column({ type: 'varchar', length: 16 })
  kind!: string;

  @Column({ type: 'jsonb', nullable: true })
  from!: unknown;

  @Column({ type: 'jsonb', nullable: true })
  to!: unknown;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_task_activity_user',
  })
  user?: UserEntity | null;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'task_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_task_activity_task',
  })
  task?: TaskInstanceEntity | null;

  @ManyToOne(() => TaskTemplateEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'template_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_task_activity_template',
  })
  template?: TaskTemplateEntity | null;
}
