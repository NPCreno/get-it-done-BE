import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';
import { TaskCommentEntity } from './task-comment.entity';
import { TaskInstanceEntity } from './taskInstance.entity';
import { TaskTemplateEntity } from './taskTemplate.entity';

/**
 * FEAT-31: a file on a task, or (`template_id`) on a repeating series. The
 * bytes are in the FE's storage; this row is the record, the access rule and
 * the count. Where it is in the description is in the description's text
 * (`![words](file:ID)`). Names match migration 1765800000000-TaskFiles.
 */
@Entity('task_files')
@Unique('UQ_task_file_url', ['url'])
@Check('CHK_task_file_target', `num_nonnulls("task_id", "template_id") = 1`)
@Check('CHK_task_file_bytes', `"bytes" > 0`)
@Index('IDX_task_file_task_id', ['task_id'])
@Index('IDX_task_file_template_id', ['template_id'])
@Index('IDX_task_file_comment_id', ['comment_id'])
@Index('IDX_task_file_user_id', ['user_id'])
@Index('IDX_task_file_deleted_by', ['deleted_by'])
export class TaskFileEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_task_file' })
  id!: string;

  @Column({ type: 'varchar', nullable: true })
  task_id!: string | null;

  @Column({ type: 'int', nullable: true })
  template_id!: number | null;

  /** The task it was added to: the day, in a series. No key: the day may go. */
  @Column({ type: 'varchar' })
  added_on!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  /** For a comment; until it is sent (`comment_id` null) only its adder's. */
  @Column({ type: 'boolean', default: false })
  in_comment!: boolean;

  @Column({ type: 'uuid', nullable: true })
  comment_id!: string | null;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'varchar', length: 100 })
  mime!: string;

  @Column({ type: 'int' })
  bytes!: number;

  @Column({ type: 'int', nullable: true })
  width!: number | null;

  @Column({ type: 'int', nullable: true })
  height!: number | null;

  @Column({ type: 'varchar', length: 500 })
  url!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  /** In the trash of `deleted_by`. */
  @Column({ type: 'timestamptz', nullable: true })
  deleted_at!: Date | null;

  @Column({ type: 'varchar', nullable: true })
  deleted_by!: string | null;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_task_file_user',
  })
  user?: UserEntity;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'task_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_task_file_task',
  })
  task?: TaskInstanceEntity | null;

  @ManyToOne(() => TaskTemplateEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'template_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_task_file_template',
  })
  template?: TaskTemplateEntity | null;

  @ManyToOne(() => TaskCommentEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'comment_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_task_file_comment',
  })
  comment?: TaskCommentEntity | null;
}
