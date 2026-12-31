import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ProjectEntity } from 'src/projects/models/projects.entity';
import { UserEntity } from 'src/user/models/user.entity';

/**
 * FEAT-23a: how one user sorts one of their task lists
 * (API_CONTRACT.sorts.lists). Written only by TaskSortService. Names match
 * migration 1765200000000-TaskSorts.
 */
@Entity('sort_prefs')
export class SortPrefEntity {
  @PrimaryColumn({ type: 'varchar', primaryKeyConstraintName: 'PK_sort_prefs' })
  user_id!: string;

  @PrimaryColumn({
    type: 'varchar',
    length: 140,
    primaryKeyConstraintName: 'PK_sort_prefs',
  })
  list_key!: string;

  /** The list's project, so the row is deleted with it; null for the others. */
  @Column({ type: 'varchar', nullable: true })
  project_id!: string | null;

  @Column({ type: 'varchar', length: 16 })
  field!: string;

  @Column({ type: 'varchar', length: 4 })
  dir!: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_sort_prefs_user',
  })
  user?: UserEntity;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'project_id',
    referencedColumnName: 'project_id',
    foreignKeyConstraintName: 'FK_sort_prefs_project',
  })
  project?: ProjectEntity | null;
}
