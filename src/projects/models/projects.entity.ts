import { TaskInstanceEntity } from 'src/task/models/taskInstance.entity';
import { UserEntity } from 'src/user/models/user.entity';
import {
  Check,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';

export type ProjectStatus = (typeof API_CONTRACT.projects.statuses)[number];

/**
 * R3a: `status` (active, finished, archived) and `finishedAt` (set when the
 * owner moves it to finished, cleared when it leaves). Names match migration
 * 1763900000000-R3ProjectProgressFocus.
 */
@Entity()
@Index('IDX_project_user_status', ['user_id', 'status'])
@Index('IDX_project_trash', ['trash_id'])
@Check('CHK_project_status', `"status" IN ('active', 'finished', 'archived')`)
export class ProjectEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ unique: true })
  project_id!: string;

  @Column({ nullable: true })
  title!: string;

  @Column({ nullable: true })
  description!: string;

  @Column({ nullable: true })
  color!: string;

  @Column({ nullable: true })
  colorLabel!: string;

  @Column({ type: 'timestamp', nullable: true })
  due_date!: Date;

  @Column({ type: 'varchar', length: 16, default: 'active' })
  status!: ProjectStatus;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt!: Date;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  deletedAt!: Date;

  /** FEAT-21a: the trash entry this row was deleted with. Hidden from reads. */
  @Column({ type: 'uuid', nullable: true, select: false })
  trash_id!: string | null;

  @ManyToOne(() => UserEntity, (user) => user.projects, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', referencedColumnName: 'user_id' })
  user!: UserEntity;

  @Column()
  user_id!: string;

  @OneToMany(() => TaskInstanceEntity, (taskInstance) => taskInstance.project)
  taskInstances!: TaskInstanceEntity[];
}
