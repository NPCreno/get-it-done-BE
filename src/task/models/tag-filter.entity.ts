import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { ProjectEntity } from 'src/projects/models/projects.entity';
import { UserEntity } from 'src/user/models/user.entity';

/**
 * FEAT-26: the tag filter one user left on one of their lists
 * (API_CONTRACT.tags.lists); no row, no filter. Written only by
 * TaskTagService. Names match migration 1765400000000-Tags.
 */
@Entity('tag_filters')
export class TagFilterEntity {
  @PrimaryColumn({ type: 'varchar', primaryKeyConstraintName: 'PK_tag_filter' })
  user_id!: string;

  @PrimaryColumn({
    type: 'varchar',
    length: 140,
    primaryKeyConstraintName: 'PK_tag_filter',
  })
  list_key!: string;

  /** The list's project, so the row is deleted with it; null for the others. */
  @Column({ type: 'varchar', nullable: true })
  project_id!: string | null;

  /** Tag ids. A deleted one may linger here; reads leave it out. */
  @Column({ type: 'uuid', array: true })
  tags!: string[];

  @Column({ type: 'varchar', length: 3, default: 'all' })
  match!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_tag_filter_user',
  })
  user?: UserEntity;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'project_id',
    referencedColumnName: 'project_id',
    foreignKeyConstraintName: 'FK_tag_filter_project',
  })
  project?: ProjectEntity | null;
}
