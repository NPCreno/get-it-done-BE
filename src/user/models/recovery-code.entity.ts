import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserEntity } from './user.entity';

/**
 * FEAT-12a: one recovery code. Only the SHA-256 of the normalized code is
 * stored (src/auth/recovery-code.ts). `usedAt` is set when the code resets
 * a password; a used code never works again. Creating a new set deletes
 * the old one. Cascades with the user (the purge removes them). Names
 * match migration 1764300000000-RecoveryCodes.
 */
@Entity('recovery_codes')
@Index('IDX_recovery_code_user_hash', ['user_id', 'codeHash'])
export class RecoveryCodeEntity {
  // The migration's DEFAULT gen_random_uuid() reads back as a generated uuid.
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_recovery_code',
  })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'char', length: 64 })
  codeHash!: string;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt!: Date | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_recovery_code_user',
  })
  user?: UserEntity;
}
