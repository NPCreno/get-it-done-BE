import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';

/**
 * FEAT-26: one user's own tag, private to them. `name` is shown as typed;
 * `name_key` (lower-cased) makes it unique. Written only by TaskTagService.
 * Names match migration 1765400000000-Tags.
 */
@Entity('tags')
@Unique('UQ_tag_user_name', ['user_id', 'name_key'])
export class TagEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_tag' })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'varchar', length: 30 })
  name!: string;

  @Column({ type: 'varchar', length: 90 })
  name_key!: string;

  /** API_CONTRACT.tags.colors */
  @Column({ type: 'varchar', length: 10 })
  color!: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_tag_user',
  })
  user?: UserEntity;
}
