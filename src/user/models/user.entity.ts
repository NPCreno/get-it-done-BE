import type { Shortcuts } from '../shortcuts';
import { normalizeEmail } from '../identifier';
import { ProjectEntity } from 'src/projects/models/projects.entity';
import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('users')
export class UserEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  fullname!: string;

  @Column({ unique: true })
  user_id!: string;

  @Column({ unique: true })
  username!: string;

  @Column({ unique: true })
  email!: string;

  @BeforeInsert()
  emailToLowerCase() {
    this.email = normalizeEmail(this.email); // trimmed and lower-cased before saving (BUG-01)
  }

  @Column()
  password!: string;

  // Preferences
  @Column({ nullable: true })
  enableNotifications!: string;

  @Column({ nullable: true })
  theme!: string;

  @Column({ nullable: true })
  soundFx!: string;

  /** FEAT-10a: 'dial' | 'ticket' | 'horizon'; null = never chosen. */
  @Column({ nullable: true })
  pomodoroStyle!: string;

  /** RD-1a: 'classic' | 'calm' | 'field'; null = classic. theme is the mode. */
  @Column({ nullable: true })
  appTheme!: string;

  /**
   * R4a notification switches. Hidden from entity reads so the existing user
   * responses do not change; GET /api/users/me/preferences selects them.
   */
  @Column({ type: 'boolean', default: true, select: false })
  notifyTaskReminders!: boolean;

  @Column({ type: 'boolean', default: true, select: false })
  notifyFocusFinished!: boolean;

  @Column({ type: 'boolean', default: true, select: false })
  notifyDailySummary!: boolean;

  /** Stored only: email needs FEAT-02. */
  @Column({ type: 'boolean', default: false, select: false })
  notifyWeeklyRecap!: boolean;

  /** R4a: IANA zone for the 09:00 / 08:00 notifications; null = UTC. */
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  timeZone!: string | null;

  /** R4a: the last password change through POST /api/users/me/password. */
  @Column({ type: 'timestamptz', nullable: true, select: false })
  passwordChangedAt!: Date | null;

  /**
   * FEAT-13a: when the email was confirmed with a link; null = not yet
   * (accounts made before FEAT-13a too).
   */
  @Column({ type: 'timestamptz', nullable: true, select: false })
  emailVerifiedAt!: Date | null;

  /**
   * RD-5a: the month (YYYY-MM, user's zone) the "month in review" card was
   * last opened or dismissed; null = never.
   */
  @Column({ type: 'varchar', length: 7, nullable: true, select: false })
  monthReviewSeen!: string | null;

  /**
   * FEAT-16e: which dashboard Home shows, API_CONTRACT.dashboardModes;
   * null = legacy. Toggling never touches the saved bulletin layout.
   */
  @Column({ type: 'varchar', length: 16, nullable: true, select: false })
  dashboardMode!: string | null;

  /** FEAT-34: {single, tips, keys} (API_CONTRACT.shortcuts); null = all defaults. */
  @Column({ type: 'jsonb', nullable: true, select: false })
  shortcuts!: Shortcuts | null;

  /** FEAT-29: what a task's timeline shows, API_CONTRACT.comments.filters; null = all. */
  @Column({ type: 'varchar', length: 10, nullable: true, select: false })
  commentFilter!: string | null;

  /**
   * ANL-01: how the account was made, API_CONTRACT.analytics.signupMethods
   * (email or the provider). Counted in admin analytics, never shown per user.
   */
  @Column({ type: 'varchar', length: 16, nullable: true, select: false })
  signupMethod!: string | null;

  /**
   * ANL-01: where the signup came from (`?ref=`, utm_source or the referring
   * site; analytics.refPattern), null = direct. Counted only.
   */
  @Column({ type: 'varchar', length: 40, nullable: true, select: false })
  signupRef!: string | null;

  /** ANL-01: the utm_campaign the signup came with, null = none. Counted only. */
  @Column({ type: 'varchar', length: 40, nullable: true, select: false })
  signupCampaign!: string | null;

  /**
   * ANL-01: the last UTC day the account used the app (a date, no time),
   * moved at most once a day. Only counted (DAU/WAU/MAU, retention); never
   * shown or returned per user.
   */
  @Column({ type: 'date', nullable: true, select: false })
  lastActiveOn!: string | null;

  /**
   * FEAT-04a: false only for an account made by an outside sign-in (Google,
   * Discord), until a password reset sets one. Such an account cannot remove
   * its last connected sign-in. Hidden from entity reads.
   */
  @Column({ type: 'boolean', default: true, select: false })
  hasPassword!: boolean;

  //role & permissions
  @Column()
  tier!: string;

  @Column({ nullable: true })
  role!: string;

  @Column({ nullable: true })
  status!: string;

  //dates
  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt!: Date;

  /**
   * Last name or username change: the six-month rule reads this, not
   * updatedAt, which every preference save moves (FEAT-10a). BUG-10: NULL =
   * never changed (signup leaves it null), so a new account can rename once.
   * Hidden from entity reads so API responses do not change;
   * UserService.updateOne selects it explicitly.
   */
  @Column({ type: 'timestamp', nullable: true, select: false })
  identityChangedAt!: Date | null;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  deletedAt!: Date;

  @Column({ type: 'timestamp', nullable: true })
  premiumExpiry!: Date;

  // security
  @Column({ type: 'timestamp', nullable: true })
  lastLoginAt!: Date;

  @Column({ nullable: true })
  loginAttempts!: number;

  /**
   * Cumulative completions: +1 on a real transition to Complete, never
   * decreased. Hidden from entity reads so API responses do not change.
   */
  @Column({
    name: 'lifetime_completed_count',
    type: 'integer',
    default: 0,
    select: false,
  })
  lifetimeCompletedCount!: number;

  @OneToMany(() => ProjectEntity, (project) => project.user)
  projects!: ProjectEntity[];
}
