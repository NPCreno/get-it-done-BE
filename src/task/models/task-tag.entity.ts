import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';
import { TagEntity } from './tag.entity';
import { TaskInstanceEntity } from './taskInstance.entity';
import { TaskTemplateEntity } from './taskTemplate.entity';

/**
 * FEAT-26: a tag on a one-off task or on a whole repeating series, never both
 * (like task_stars). `user_id` is the tag's owner. Names match migration
 * 1765400000000-Tags.
 */
@Entity('task_tags')
@Unique('UQ_task_tag_task', ['tag_id', 'task_id'])
@Unique('UQ_task_tag_template', ['tag_id', 'template_id'])
@Index('IDX_task_tag_task', ['task_id'])
@Index('IDX_task_tag_template', ['template_id'])
@Check('CHK_task_tag_target', `num_nonnulls("task_id", "template_id") = 1`)
export class TaskTagEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_task_tag' })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'uuid' })
  tag_id!: string;

  @Column({ type: 'varchar', nullable: true })
  task_id!: string | null;

  /** The template's integer `id`, as `task_instance_entity."templateId"`. */
  @Column({ type: 'integer', nullable: true })
  template_id!: number | null;

  /** The order the tags were picked in. */
  @Column({ type: 'smallint', default: 0 })
  pos!: number;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_task_tag_user',
  })
  user?: UserEntity;

  @ManyToOne(() => TagEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'tag_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_task_tag_tag',
  })
  tag?: TagEntity;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'task_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_task_tag_task',
  })
  task?: TaskInstanceEntity | null;

  @ManyToOne(() => TaskTemplateEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'template_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_task_tag_template',
  })
  template?: TaskTemplateEntity | null;
}
