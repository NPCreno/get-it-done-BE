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
import { TaskInstanceEntity } from './taskInstance.entity';
import { TaskTemplateEntity } from './taskTemplate.entity';

/**
 * FEAT-22a: one user's star, private to them (a shared project's members each
 * have their own). It points at a one-off task or at a whole repeating series,
 * never both. Written only by TaskStarService. Names match migration
 * 1765100000000-TaskStars.
 */
@Entity('task_stars')
@Unique('UQ_task_star_user_task', ['user_id', 'task_id'])
@Unique('UQ_task_star_user_template', ['user_id', 'template_id'])
@Index('IDX_task_star_task', ['task_id'])
@Index('IDX_task_star_template', ['template_id'])
@Check('CHK_task_star_target', `num_nonnulls("task_id", "template_id") = 1`)
export class TaskStarEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_task_star',
  })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'varchar', nullable: true })
  task_id!: string | null;

  /** The template's integer `id`, as `task_instance_entity."templateId"`. */
  @Column({ type: 'integer', nullable: true })
  template_id!: number | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  starredAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_task_star_user',
  })
  user?: UserEntity;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'task_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_task_star_task',
  })
  task?: TaskInstanceEntity | null;

  @ManyToOne(() => TaskTemplateEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'template_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_task_star_template',
  })
  template?: TaskTemplateEntity | null;
}
