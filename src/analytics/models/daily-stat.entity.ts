import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * ANL-01: one closed UTC day of aggregate numbers (`metrics`, see
 * `DayMetrics`), written once by the rollup. Counts only: no user ids.
 * Names match migration 1765000000000-Analytics.
 */
@Entity('daily_stats')
export class DailyStatEntity {
  @PrimaryColumn({ type: 'date', primaryKeyConstraintName: 'PK_daily_stats' })
  day!: string;

  @Column({ type: 'jsonb' })
  metrics!: Record<string, unknown>;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  computedAt!: Date;
}
