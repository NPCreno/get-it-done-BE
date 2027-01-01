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

/** Someone mentioned in a comment: `@name` is how the text has them. */
export interface CommentMention {
  user_id: string;
  username: string;
}

/**
 * FEAT-29: a comment on a task, or (`template_id`) on a whole repeating
 * series. Written only by TaskCommentService, in SQL. Names match migration
 * 1765700000000-TaskComments.
 */
@Entity('task_comments')
@Index('IDX_task_comment_task', ['task_id', 'created_at'])
@Index('IDX_task_comment_template', ['template_id', 'created_at'])
@Check('CHK_task_comment_target', `num_nonnulls("task_id", "template_id") = 1`)
export class TaskCommentEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_task_comment',
  })
  id!: string;

  @Column({ type: 'varchar', nullable: true })
  task_id!: string | null;

  @Column({ type: 'int', nullable: true })
  template_id!: number | null;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'text' })
  body!: string;

  @Column({ type: 'jsonb', default: [] })
  mentions!: CommentMention[];

  /**
   * Other people were on the task's project when it was written. A note made
   * before that stays its author's own, also after the project is shared.
   */
  @Column({ type: 'boolean', default: false })
  shared!: boolean;

  /** The text before the last edit. */
  @Column({ type: 'text', nullable: true })
  previous_body!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  edited_at!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  deleted_at!: Date | null;

  @Column({ type: 'varchar', nullable: true })
  deleted_by!: string | null;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_task_comment_user',
  })
  user?: UserEntity;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'task_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_task_comment_task',
  })
  task?: TaskInstanceEntity | null;

  @ManyToOne(() => TaskTemplateEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'template_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_task_comment_template',
  })
  template?: TaskTemplateEntity | null;
}
