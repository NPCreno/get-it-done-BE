import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { UserEntity } from 'src/user/models/user.entity';
import { TaskInstanceEntity } from 'src/task/models/taskInstance.entity';
import { ProjectEntity } from 'src/projects/models/projects.entity';

/**
 * One finished focus (Pomodoro) session (R3a). `client_id` is the client's
 * own id for the session, unique per user, so a retried POST stores nothing
 * new. `project_id` is copied from the task at write time, never taken from
 * the body. Totals are only ever the viewer's own rows. Names match
 * migration 1763900000000-R3ProjectProgressFocus.
 */
@Entity('focus_session_entity')
@Unique('UQ_focus_session_client', ['user_id', 'client_id'])
@Check('CHK_focus_session_minutes', '"minutes" BETWEEN 1 AND 180')
@Index('IDX_focus_session_user_ended', ['user_id', 'ended_at'])
@Index('IDX_focus_session_project_ended', ['project_id', 'ended_at'])
export class FocusSessionEntity {
  // The migration's DEFAULT gen_random_uuid() reads back as a generated uuid.
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_focus_session',
  })
  id!: string;

  @Column({ type: 'varchar' })
  user_id!: string;

  @Column({ type: 'uuid' })
  client_id!: string;

  @Column({ type: 'varchar', nullable: true })
  task_id!: string | null;

  @Column({ type: 'varchar', nullable: true })
  project_id!: string | null;

  @Column({ type: 'timestamptz' })
  started_at!: Date;

  @Column({ type: 'timestamptz' })
  ended_at!: Date;

  @Column({ type: 'int' })
  minutes!: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_focus_session_user',
  })
  user?: UserEntity;

  @ManyToOne(() => TaskInstanceEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'task_id',
    referencedColumnName: 'task_id',
    foreignKeyConstraintName: 'FK_focus_session_task',
  })
  task?: TaskInstanceEntity | null;

  @ManyToOne(() => ProjectEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'project_id',
    referencedColumnName: 'project_id',
    foreignKeyConstraintName: 'FK_focus_session_project',
  })
  project?: ProjectEntity | null;
}
