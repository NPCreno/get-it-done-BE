import { UserEntity } from 'src/user/models/user.entity';
import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** R4a: the kinds a notification row can have (notifications_type_enum). */
export const NOTIFICATION_TYPES = [
  'achievement',
  'milestone',
  'streak',
  'levelUp',
  'reward',
  'taskDue',
  'assignment',
  'focusFinished',
  'dailySummary',
  'projectProgress',
  'info',
  'comment',
  'mention',
  'ready',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * R4a: a server-made notification (reminder, summary, ...) carries a
 * dedupeKey and is inserted with ON CONFLICT DO NOTHING, so it exists at most
 * once per user (migration R4NotificationPreferences).
 */
@Index('UQ_notification_dedupe', ['user', 'dedupeKey'], {
  unique: true,
  where: '"dedupeKey" IS NOT NULL',
})
@Entity('notifications')
export class NotificationsEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ unique: true })
  notif_id!: string;

  @Index()
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', referencedColumnName: 'user_id' })
  user!: UserEntity;

  @Column({ type: 'enum', enum: NOTIFICATION_TYPES })
  type!: NotificationType;

  @Column()
  title!: string;

  @Column({ nullable: true })
  message!: string;

  @Index()
  @Column()
  read!: boolean;

  @Column({
    type: 'enum',
    enum: ['acknowledge', 'complete', 'claim'],
    nullable: true,
  })
  actionType?: 'acknowledge' | 'complete' | 'claim';

  @Column({ nullable: true })
  actionTarget?: string;

  @Column('simple-json', { nullable: true })
  metadata?: Record<string, any>;

  /** R4a: `due:{task_id}:{date}`, `summary:{date}`, ...; null for the older kinds. */
  @Column({ type: 'varchar', length: 120, nullable: true })
  dedupeKey?: string | null;

  @Index()
  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt!: Date;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  deletedAt!: Date;
}
