import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';
import { TaskInstanceEntity } from './taskInstance.entity';

/**
 * FEAT-23a: a task's place in one user's own ("Manual") order of a list, a
 * fractional key. A task without a row is new to the list and shows on top.
 * Written only by TaskSortService. Names match migration
 * 1765200000000-TaskSorts.
 */
@Entity('manual_rank')
@Index('IDX_manual_rank_task', ['task_id'])
export class ManualRankEntity {
  @PrimaryColumn({
    type: 'varchar',
    primaryKeyConstraintName: 'PK_manual_rank',
  })
  user_id!: string;

  @PrimaryColumn({
    type: 'varchar',
    length: 140,
    primaryKeyConstraintName: 'PK_manual_rank',
  })
  list_key!: string;

  @PrimaryColumn({
    type: 'varchar',
    primaryKeyConstraintName: 'PK_manual_rank',
  })
  task_id!: string;

  @Column({ type: 'varchar', collation: 'C' })
  rank!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_manual_rank_user',
  })
  user?: UserEntity;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'task_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_manual_rank_task',
  })
  task?: TaskInstanceEntity;
}
