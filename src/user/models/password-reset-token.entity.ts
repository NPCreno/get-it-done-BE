import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { UserEntity } from './user.entity';

/**
 * FEAT-02a: one password-reset email link. Only the SHA-256 of the token is
 * stored (src/auth/reset-token.ts). `usedAt` is set when the link resets the
 * password; a newer link or a reset moves `expiresAt` of the others to that
 * moment, so only the newest link works and the hourly cap still counts
 * them. Cascades with the user. Names match migration
 * 1764400000000-PasswordResetTokens.
 */
@Entity('password_reset_tokens')
@Unique('UQ_password_reset_token_hash', ['tokenHash'])
@Index('IDX_password_reset_token_user_created', ['user_id', 'createdAt'])
export class PasswordResetTokenEntity {
  // The migration's DEFAULT gen_random_uuid() reads back as a generated uuid.
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_password_reset_token',
  })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'char', length: 64 })
  tokenHash!: string;

  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt!: Date | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_password_reset_token_user',
  })
  user?: UserEntity;
}
