import { IsString, ValidateBy, ValidateIf } from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import { isCalendarDate, parseRule } from '../repeat-rule';

const { messages } = API_CONTRACT.repeat;

const IsRepeatRule = () =>
  ValidateBy({
    name: 'isRepeatRule',
    validator: {
      validate: (v) => parseRule(v) !== null,
      defaultMessage: () => messages.badRule,
    },
  });

const IsCalendarDate = () =>
  ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: isCalendarDate,
      defaultMessage: () => messages.badStart,
    },
  });

/** FEAT-25: how a new task repeats (`repeat` of CreateTaskDto). */
export class RepeatDto {
  @IsString()
  @IsRepeatRule()
  rrule!: string;

  /** The local calendar date it starts on, `yyyy-mm-dd`. */
  @IsCalendarDate()
  start!: string;
}

/** FEAT-25: `PATCH /tasks/:task_id/repeat`; rrule null stops the repeating. */
export class UpdateRepeatDto {
  @ValidateIf((o: UpdateRepeatDto) => o.rrule !== null)
  @IsString()
  @IsRepeatRule()
  rrule!: string | null;

  @ValidateIf((o: UpdateRepeatDto) => o.rrule !== null)
  @IsCalendarDate()
  start?: string;
}
