import {
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';

/**
 * FEAT-16a: one bulletin layout per account (API_CONTRACT.bulletin). jsonb
 * columns are validated on write (PutLayoutDto, layout-rules) and read
 * defensively (normalizeStored). `version` guards against two tabs
 * overwriting each other. Written only by DashboardLayoutService and
 * UploadsService. Names match migration 1764600000000-Bulletin.
 */
@Entity('dashboard_layouts')
export class DashboardLayoutEntity {
  @PrimaryColumn({
    type: 'varchar',
    primaryKeyConstraintName: 'PK_dashboard_layouts',
  })
  user_id!: string;

  @Column({ type: 'jsonb' })
  wide!: unknown[];

  @Column({ type: 'jsonb' })
  phone!: unknown[];

  @Column({ type: 'jsonb', nullable: true })
  background!: Record<string, unknown> | null;

  @Column({ type: 'jsonb' })
  stickers!: unknown[];

  @Column({ type: 'int' })
  version!: number;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @OneToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_dashboard_layouts_user',
  })
  user?: UserEntity;
}
