import {
  Check,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';
import { TaskInstanceEntity } from './taskInstance.entity';
import { TaskTemplateEntity } from './taskTemplate.entity';

/**
 * FEAT-29: how far one person has read a task's (or a series') comments.
 * Names match migration 1765700000000-TaskComments.
 */
@Entity('task_comment_reads')
@Unique('UQ_task_comment_read_task', ['user_id', 'task_id'])
@Unique('UQ_task_comment_read_template', ['user_id', 'template_id'])
@Check(
  'CHK_task_comment_read_target',
  `num_nonnulls("task_id", "template_id") = 1`,
)
export class TaskCommentReadEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_task_comment_read',
  })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'varchar', nullable: true })
  task_id!: string | null;

  @Column({ type: 'int', nullable: true })
  template_id!: number | null;

  @Column({ type: 'timestamptz' })
  last_read_at!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_task_comment_read_user',
  })
  user?: UserEntity;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'task_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_task_comment_read_task',
  })
  task?: TaskInstanceEntity | null;

  @ManyToOne(() => TaskTemplateEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'template_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_task_comment_read_template',
  })
  template?: TaskTemplateEntity | null;
}
