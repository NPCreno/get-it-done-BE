import {
  Column,
  Index,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { TaskInstanceEntity } from './taskInstance.entity';
import { UserEntity } from 'src/user/models/user.entity';
import { ProjectEntity } from 'src/projects/models/projects.entity';

@Entity()
@Index('IDX_task_template_trash', ['trash_id'])
export class TaskTemplateEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  user_id!: string;

  @Column({ nullable: true })
  project_id!: string;

  /** REF-14c: migration TemplateAndTokenForeignKeys. The code reads user_id. */
  @ManyToOne(() => UserEntity, {
    onDelete: 'CASCADE',
    createForeignKeyConstraints: true,
  })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'user_id',
    foreignKeyConstraintName: 'FK_task_template_user',
  })
  user?: UserEntity;

  /** REF-14c: hard-deleting a project removes its templates. */
  @ManyToOne(() => ProjectEntity, {
    onDelete: 'CASCADE',
    nullable: true,
    createForeignKeyConstraints: true,
  })
  @JoinColumn({
    name: 'project_id',
    referencedColumnName: 'project_id',
    foreignKeyConstraintName: 'FK_task_template_project',
  })
  project?: ProjectEntity | null;

  @Column({ unique: true })
  taskTemplate_id!: string;

  @Column()
  title!: string;

  @Column({ nullable: true })
  description!: string;

  /** What each new copy starts with; null (made before this) is Medium. */
  @Column({ type: 'varchar', length: 10, nullable: true })
  priority!: 'Low' | 'Medium' | 'High' | null;

  @Column({
    type: 'enum',
    enum: ['Day', 'Week', 'Month'],
  })
  repeat_every!: 'Day' | 'Week' | 'Month';

  @Column({ type: 'simple-array', nullable: true })
  repeat_days!: string[]; // e.g., ["Monday", "Thursday"]

  @Column({ type: 'timestamp' })
  start_date!: Date;

  @Column({ type: 'timestamp', nullable: true })
  end_date!: Date;

  /**
   * FEAT-25: how it repeats, as an iCal RRULE (`repeat-rule.ts`). Null on a
   * template made before that: then the columns above are the rule. When set,
   * they hold the nearest old rule, for older apps.
   */
  @Column({ type: 'varchar', length: 200, nullable: true })
  rrule!: string | null;

  /** The local calendar date the rule counts from, `yyyy-mm-dd`. */
  @Column({ type: 'date', nullable: true })
  rrule_start!: string | null;

  /** COUNT rules: times done before `rrule_start` (the schedule was changed). */
  @Column({ type: 'integer', default: 0 })
  count_before!: number;

  //dates
  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt!: Date;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  deletedAt!: Date;

  /** FEAT-21a: the trash entry this row was deleted with. Hidden from reads. */
  @Column({ type: 'uuid', nullable: true, select: false })
  trash_id!: string | null;

  @OneToMany(() => TaskInstanceEntity, (instance) => instance.template)
  instances!: TaskInstanceEntity[];
}
