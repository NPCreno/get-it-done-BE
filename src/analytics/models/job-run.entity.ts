import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * ANL-01: one run of a scheduled job (API_CONTRACT.analytics.jobs): when it
 * started, how long it took, how many items it handled, whether it worked.
 * No user data. Kept analytics.jobRunsKeepDays. Names match migration
 * 1765000000000-Analytics.
 */
@Entity('job_runs')
@Index('IDX_job_runs_job_started', ['job', 'startedAt'])
export class JobRunEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_job_runs' })
  id!: string;

  @Column({ type: 'varchar', length: 32 })
  job!: string;

  @Column({ type: 'timestamptz' })
  startedAt!: Date;

  @Column({ type: 'integer' })
  ms!: number;

  @Column({ type: 'integer', default: 0 })
  items!: number;

  @Column({ type: 'boolean' })
  ok!: boolean;
}
