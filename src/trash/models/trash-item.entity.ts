import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';
import { TaskInstanceEntity } from 'src/task/models/taskInstance.entity';
import { TaskTemplateEntity } from 'src/task/models/taskTemplate.entity';
import { ProjectEntity } from 'src/projects/models/projects.entity';

/**
 * FEAT-21a: one thing in someone's trash: a task, a repeating series (its
 * template) or a project. `user_id` is who deleted it (only they see it).
 * Every row deleted with it carries `trash_id` = this id, so a restore brings
 * back exactly those rows. Exactly one of task_id, template_id, project_id is
 * set (the one `kind` names). Each ref cascades, so when the row goes for good
 * (the 30-day purge, delete forever, a parent's purge, an account purge) the
 * trash row goes too. Names match migration 1764900000000-Trash.
 */
@Entity('trash_items')
@Check('CHK_trash_kind', `"kind" IN ('task', 'series', 'project')`)
@Check(
  'CHK_trash_ref',
  `("kind" = 'task' AND "task_id" IS NOT NULL AND "template_id" IS NULL AND "project_id" IS NULL)
    OR ("kind" = 'series' AND "template_id" IS NOT NULL AND "task_id" IS NULL AND "project_id" IS NULL)
    OR ("kind" = 'project' AND "project_id" IS NOT NULL AND "task_id" IS NULL AND "template_id" IS NULL)`,
)
@Index('IDX_trash_user_trashed', ['user_id', 'trashedAt'])
@Index('IDX_trash_trashed', ['trashedAt'])
@Index('IDX_trash_task', ['task_id'])
@Index('IDX_trash_template', ['template_id'])
@Index('IDX_trash_project', ['project_id'])
export class TrashItemEntity {
  // The migration's DEFAULT gen_random_uuid() reads back as a generated uuid.
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_trash_items',
  })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'varchar', length: 10 })
  kind!: 'task' | 'series' | 'project';

  @Column({ type: 'varchar', nullable: true })
  task_id!: string | null;

  @Column({ type: 'integer', nullable: true })
  template_id!: number | null;

  @Column({ type: 'varchar', nullable: true })
  project_id!: string | null;

  /** The title when it was deleted (the row itself is hidden from reads). */
  @Column({ type: 'varchar', length: 200 })
  title!: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  trashedAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_trash_user',
  })
  user?: UserEntity;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'task_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_trash_task',
  })
  task?: TaskInstanceEntity | null;

  @ManyToOne(() => TaskTemplateEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'template_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_trash_template',
  })
  template?: TaskTemplateEntity | null;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'project_id',
    referencedColumnName: 'project_id',
    foreignKeyConstraintName: 'FK_trash_project',
  })
  project?: ProjectEntity | null;
}
