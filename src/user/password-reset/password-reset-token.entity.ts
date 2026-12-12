import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';

/**
 * A password reset link (FEAT-01a). Only the sha256 of the secret is stored.
 * `used_at` is set when the link is used or replaced by a newer one. Constraint
 * names match migration 1764300000000-PasswordResetTokens.
 */
@Entity('password_reset_tokens')
@Unique('UQ_prt_prefix', ['prefix'])
@Index('IDX_prt_user_created', ['user_id', 'created_at'])
export class PasswordResetTokenEntity {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_prt' })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'varchar', length: 16 })
  prefix!: string;

  @Column({ type: 'char', length: 64 })
  secret_hash!: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  created_at!: Date;

  @Column({ type: 'timestamptz' })
  expires_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  used_at!: Date | null;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_prt_user',
  })
  user?: UserEntity;
}
