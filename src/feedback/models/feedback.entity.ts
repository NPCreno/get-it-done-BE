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
 * FEAT-06: one piece of in-app feedback. Cascades with the user, so the
 * 30-day account purge removes it. Names match migration
 * 1764860000000-Feedback.
 */
@Entity('feedback')
@Check('CHK_feedback_category', `"category" IN ('bug', 'idea', 'other')`)
@Index('IDX_feedback_created', ['createdAt'])
@Index('IDX_feedback_user_created', ['user_id', 'createdAt'])
export class FeedbackEntity {
  // The migration's DEFAULT gen_random_uuid() reads back as a generated uuid.
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_feedback' })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'varchar', length: 20 })
  category!: string;

  @Column({ type: 'varchar', length: 2000 })
  message!: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  page!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  /** ANL-01: when an admin marked it read in analytics; null = unread. */
  @Column({ type: 'timestamptz', nullable: true, select: false })
  readAt!: Date | null;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_feedback_user',
  })
  user?: UserEntity;
}
