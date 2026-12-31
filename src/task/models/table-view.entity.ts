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
 * FEAT-27: how one user left one of their tables
 * (API_CONTRACT.tableViews.lists). Written only by TableViewService. Names
 * match migration 1765500000000-TableViews.
 */
@Entity('table_views')
export class TableViewEntity {
  @PrimaryColumn({ type: 'varchar', primaryKeyConstraintName: 'PK_table_view' })
  user_id!: string;

  @PrimaryColumn({
    type: 'varchar',
    length: 140,
    primaryKeyConstraintName: 'PK_table_view',
  })
  list_key!: string;

  /** The list's project, so the row is deleted with it; null for the others. */
  @Column({ type: 'varchar', nullable: true })
  project_id!: string | null;

  /** API_CONTRACT.tableViews.fields.saved without `list`; read through normalizeView. */
  @Column({ type: 'jsonb' })
  view!: unknown;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_table_view_user',
  })
  user?: UserEntity;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'project_id',
    referencedColumnName: 'project_id',
    foreignKeyConstraintName: 'FK_table_view_project',
  })
  project?: ProjectEntity | null;
}
