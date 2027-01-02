import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDate,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import { IsAfterOrEqual } from 'src/common/is-after-or-equal';
import { RepeatDto } from './repeat-dto';
import { IsTagNames } from './tag-dto';

const { limits } = API_CONTRACT;
/** The old repeat fields are read only without `repeat`. */
const isRecurring = (o: CreateTaskDto) => o.isRecurring === true && !o.repeat;
const isWeekly = (o: CreateTaskDto) =>
  isRecurring(o) && o.repeat_every === 'Week';

/** Owner is the token identity, never a body field. */
export class CreateTaskDto {
  /** FEAT-35: a one-off task's id, chosen by the device; the same one again adds nothing. */
  @IsOptional()
  @Matches(new RegExp(API_CONTRACT.sync.taskId))
  task_id?: string;

  @IsOptional()
  @IsString()
  project_id?: string;

  @IsString()
  @MinLength(limits.titleMin)
  @MaxLength(limits.titleMax)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(limits.descriptionMax)
  description?: string;

  @IsIn([...API_CONTRACT.taskPriorities])
  priority!: 'Low' | 'Medium' | 'High';

  @IsIn([...API_CONTRACT.newTaskStatuses])
  status!: 'Pending' | 'Complete';

  @IsBoolean()
  isRecurring!: boolean;

  /** FEAT-25: how it repeats; wins over the repeat fields below. */
  @IsOptional()
  @ValidateNested()
  @Type(() => RepeatDto)
  repeat?: RepeatDto;

  @ValidateIf(isRecurring)
  @IsIn([...API_CONTRACT.repeatEvery])
  repeat_every?: 'Day' | 'Week' | 'Month';

  @ValidateIf(isWeekly)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn([...API_CONTRACT.weekdays], { each: true })
  repeat_days?: string[];

  /** The first day: of the series, or (FEAT-33) of a one-off task with a due date. */
  @ValidateIf(
    (o: CreateTaskDto) =>
      isRecurring(o) || (o.start_date !== undefined && o.start_date !== null),
  )
  @Type(() => Date)
  @IsDate()
  start_date?: Date;

  @ValidateIf(
    (o: CreateTaskDto) =>
      isRecurring(o) && o.end_date !== undefined && o.end_date !== null,
  )
  @Type(() => Date)
  @IsDate()
  @IsAfterOrEqual('start_date')
  end_date?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  due_date?: Date;

  /**
   * FEAT-09a: assign at creation. Only for a non-recurring task in a project;
   * the project owner or a member. Null or absent = unassigned.
   */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  assignee_id?: string | null;

  /** FEAT-26: the creator's own tags on it, by name; new names become tags. */
  @IsOptional()
  @IsTagNames()
  tags?: string[];
}
