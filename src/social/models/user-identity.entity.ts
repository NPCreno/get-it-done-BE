import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';

/**
 * FEAT-04a: an outside sign-in (Google, Discord) connected to an account.
 * `subject` is the provider's stable user id (Google `sub`, Discord `id`),
 * never the email. One row per (provider, subject) and per (user,
 * provider). `email` is what the provider reported at connect time, shown
 * in Settings only; it is never used to sign in. Cascades with the user.
 * Names match migration 1764830000000-SocialIdentities.
 */
@Entity('user_identities')
@Unique('UQ_user_identity_subject', ['provider', 'subject'])
@Unique('UQ_user_identity_user_provider', ['user_id', 'provider'])
@Index('IDX_user_identity_user', ['user_id'])
export class UserIdentityEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_user_identity',
  })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'varchar', length: 16 })
  provider!: string;

  @Column({ type: 'varchar', length: 255 })
  subject!: string;

  @Column({ type: 'varchar', length: 320, nullable: true })
  email!: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_user_identity_user',
  })
  user?: UserEntity;
}
