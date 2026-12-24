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
 * FEAT-13a: one email-confirmation link. Only the SHA-256 of the token is
 * stored (src/auth/reset-token.ts). `usedAt` is set when the link confirms
 * the email; a newer link or a confirmation moves `expiresAt` of the others
 * to that moment, so only the newest link works and the hourly cap still
 * counts them. Cascades with the user. Names match migration
 * 1764700000000-EmailVerification.
 */
@Entity('email_verification_tokens')
@Unique('UQ_email_verification_token_hash', ['tokenHash'])
@Index('IDX_email_verification_token_user_created', ['user_id', 'createdAt'])
export class EmailVerificationTokenEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_email_verification_token',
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
    foreignKeyConstraintName: 'FK_email_verification_token_user',
  })
  user?: UserEntity;
}
