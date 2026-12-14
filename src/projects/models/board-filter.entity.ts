import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ProjectEntity } from './projects.entity';
import { UserEntity } from 'src/user/models/user.entity';

/**
 * FEAT-15a: one user's saved filters and sort for one board (project), so
 * the Projects page and a pinned board widget show the same thing. Written
 * only by BoardFiltersService (upsert). Names match migration
 * 1764500000000-Boards.
 */
@Entity('board_filters')
export class BoardFilterEntity {
  @PrimaryColumn({
    type: 'varchar',
    primaryKeyConstraintName: 'PK_board_filters',
  })
  user_id!: string;

  @PrimaryColumn({
    type: 'varchar',
    primaryKeyConstraintName: 'PK_board_filters',
  })
  project_id!: string;

  /** API_CONTRACT.boards.fields.filterSet; validated by the DTO. */
  @Column({ type: 'jsonb' })
  filters!: Record<string, unknown>;

  @Column({ type: 'varchar', length: 16, default: 'manual' })
  sort!: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_board_filters_user',
  })
  user?: UserEntity;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'project_id',
    referencedColumnName: 'project_id',
    foreignKeyConstraintName: 'FK_board_filters_project',
  })
  project?: ProjectEntity;
}
