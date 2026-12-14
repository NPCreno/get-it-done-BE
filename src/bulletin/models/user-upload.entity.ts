import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';

/**
 * FEAT-16b: an image a user uploaded for the bulletin board (a sticker or a
 * background). The file is in the FE's Vercel Blob store; this row is the
 * record and the per-account count. Created and deleted only through the FE
 * server route. Names match migration 1764600000000-Bulletin.
 */
@Entity('user_uploads')
@Check('CHK_user_uploads_kind', `"kind" IN ('sticker', 'background')`)
@Index('IDX_user_uploads_user_kind', ['user_id', 'kind'])
export class UserUploadEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_user_uploads',
  })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'varchar', length: 16 })
  kind!: string;

  @Column({ type: 'varchar', length: 500 })
  url!: string;

  @Column({ type: 'int' })
  bytes!: number;

  @Column({ type: 'int' })
  width!: number;

  @Column({ type: 'int' })
  height!: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_user_uploads_user',
  })
  user?: UserEntity;
}
