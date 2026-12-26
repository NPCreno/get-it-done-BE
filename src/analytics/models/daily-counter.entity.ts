import { Check, Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * ANL-01: how many times an event (API_CONTRACT.analytics.events) happened
 * on a UTC day. No user id, no detail. Names match migration
 * 1765000000000-Analytics.
 */
@Entity('daily_counters')
@Check('CHK_daily_counters_count', `"count" >= 0`)
export class DailyCounterEntity {
  @PrimaryColumn({
    type: 'date',
    primaryKeyConstraintName: 'PK_daily_counters',
  })
  day!: string;

  @PrimaryColumn({
    type: 'varchar',
    length: 32,
    primaryKeyConstraintName: 'PK_daily_counters',
  })
  event!: string;

  @Column({ type: 'integer', default: 0 })
  count!: number;
}
