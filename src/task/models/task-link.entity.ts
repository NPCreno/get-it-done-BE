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
import { TaskInstanceEntity } from './taskInstance.entity';

/**
 * FEAT-32: `after_id` comes after `before_id`. Between two tasks, never a
 * series. Names match migration 1765900000000-TaskLinks.
 */
@Entity('task_links')
@Unique('UQ_task_link_pair', ['before_id', 'after_id'])
@Check('CHK_task_link_self', `"before_id" <> "after_id"`)
@Index('IDX_task_link_after', ['after_id'])
export class TaskLinkEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_task_link' })
  id!: string;

  @Column({ type: 'varchar' })
  before_id!: string;

  @Column({ type: 'varchar' })
  after_id!: string;

  @Column({ type: 'varchar', nullable: true })
  created_by!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  /** Taken away; kept a short while for an Undo. */
  @Column({ type: 'timestamptz', nullable: true })
  removed_at!: Date | null;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'before_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_task_link_before',
  })
  before?: TaskInstanceEntity;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'after_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_task_link_after',
  })
  after?: TaskInstanceEntity;

  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'created_by',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_task_link_user',
  })
  creator?: UserEntity | null;
}
