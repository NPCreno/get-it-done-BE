import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { getMetadataStorage } from 'class-validator';
import { VerifyEmailDto } from '../user/dto/email-verification.dto';
import { API_CONTRACT } from './api-contract';
import { CreateTaskDto } from '../task/dto/create-task-dto';
import { UpdateTaskDto } from '../task/dto/update-task-dto';
import { CreateTaskSubInstanceDto } from '../task/dto/create-task-subInstance-dto';
import { CreateProjectDto } from '../projects/dto/create-project-dto';
import { UpdateProjectDto } from '../projects/dto/update-project-dto';
import { CreateFocusSessionDto } from '../focus/dto/create-focus-session.dto';
import { CreateUserDto } from '../user/dto/create-user-dto';
import { UpdateUserDto } from '../user/dto/update-user-dto';
import { ChangePasswordDto } from '../user/dto/account.dto';
import { RecoverDto } from '../user/dto/recovery.dto';
import {
  PasswordResetConfirmDto,
  PasswordResetRequestDto,
} from '../user/dto/password-reset.dto';
import { AddMemberDto } from '../chat/dto/add-member.dto';
import { SendMessageDto } from '../chat/dto/send-message.dto';
import { ListMessagesQueryDto } from '../chat/dto/list-messages-query.dto';

const L = API_CONTRACT.limits;

function metas(cls: new () => object, property: string, type: string) {
  return getMetadataStorage()
    .getTargetValidationMetadatas(cls, '', false, false)
    .filter((m) => m.propertyName === property && m.name === type);
}

function constraint(
  cls: new () => object,
  property: string,
  type: string,
): unknown {
  const m = metas(cls, property, type);
  if (m.length === 0) throw new Error(`${cls.name}.${property} has no ${type}`);
  return m[0].constraints?.[0];
}

describe('API contract', () => {
  it('docs/api-contract.json equals API_CONTRACT (run pnpm contract:export)', () => {
    const file = JSON.parse(
      readFileSync(
        join(__dirname, '..', '..', 'docs', 'api-contract.json'),
        'utf8',
      ),
    );
    expect(file).toEqual(JSON.parse(JSON.stringify(API_CONTRACT)));
  });

  it('task DTOs use the contract enums', () => {
    expect(constraint(CreateTaskDto, 'priority', 'isIn')).toEqual([
      ...API_CONTRACT.taskPriorities,
    ]);
    expect(constraint(CreateTaskDto, 'status', 'isIn')).toEqual([
      ...API_CONTRACT.newTaskStatuses,
    ]);
    expect(constraint(CreateTaskDto, 'repeat_every', 'isIn')).toEqual([
      ...API_CONTRACT.repeatEvery,
    ]);
    expect(constraint(CreateTaskDto, 'repeat_days', 'isIn')).toEqual([
      ...API_CONTRACT.weekdays,
    ]);
    expect(constraint(UpdateTaskDto, 'priority', 'isIn')).toEqual([
      ...API_CONTRACT.taskPriorities,
    ]);
    expect(constraint(UpdateTaskDto, 'status', 'isIn')).toEqual([
      ...API_CONTRACT.taskStatuses,
    ]);
    expect(constraint(CreateTaskSubInstanceDto, 'status', 'isIn')).toEqual([
      ...API_CONTRACT.newTaskStatuses,
    ]);
  });

  it('task, project and sub-task titles use the contract limits', () => {
    for (const cls of [
      CreateTaskDto,
      UpdateTaskDto,
      CreateTaskSubInstanceDto,
      CreateProjectDto,
      UpdateProjectDto,
    ]) {
      expect(constraint(cls, 'title', 'maxLength')).toBe(L.titleMax);
      expect(constraint(cls, 'title', 'minLength')).toBe(L.titleMin);
    }
    expect(constraint(CreateTaskDto, 'description', 'maxLength')).toBe(
      L.descriptionMax,
    );
    expect(constraint(CreateProjectDto, 'colorLabel', 'maxLength')).toBe(
      L.colorLabelMax,
    );
  });

  it('user DTOs use the contract limits, patterns and enums', () => {
    for (const cls of [CreateUserDto, UpdateUserDto]) {
      expect(constraint(cls, 'fullname', 'minLength')).toBe(L.fullnameMin);
      expect(constraint(cls, 'fullname', 'maxLength')).toBe(L.fullnameMax);
      expect(constraint(cls, 'username', 'minLength')).toBe(L.usernameMin);
      expect(constraint(cls, 'username', 'maxLength')).toBe(L.usernameMax);
      expect((constraint(cls, 'username', 'matches') as RegExp).source).toBe(
        API_CONTRACT.patterns.username,
      );
    }
    // R4a: the new password follows the signup rules (UpdateUserDto no
    // longer takes a password).
    for (const [cls, prop] of [
      [CreateUserDto, 'password'],
      [ChangePasswordDto, 'newPassword'],
      [RecoverDto, 'newPassword'],
      [PasswordResetConfirmDto, 'newPassword'],
    ] as const) {
      expect(constraint(cls, prop, 'minLength')).toBe(L.passwordMin);
      expect(constraint(cls, prop, 'maxLength')).toBe(L.passwordMax);
      expect((constraint(cls, prop, 'matches') as RegExp).source).toBe(
        API_CONTRACT.patterns.password,
      );
    }
    expect(constraint(UpdateUserDto, 'theme', 'isIn')).toEqual([
      ...API_CONTRACT.themes,
    ]);
    expect(constraint(UpdateUserDto, 'soundFx', 'isIn')).toEqual([
      ...API_CONTRACT.booleanStrings,
    ]);
    expect(constraint(UpdateUserDto, 'enableNotifications', 'isIn')).toEqual([
      ...API_CONTRACT.booleanStrings,
    ]);
  });

  it('pomodoroStyles is exported and UpdateUserDto uses exactly that list (FEAT-10a)', () => {
    expect(API_CONTRACT.pomodoroStyles).toEqual(['dial', 'ticket', 'horizon']);
    expect(constraint(UpdateUserDto, 'pomodoroStyle', 'isIn')).toEqual([
      ...API_CONTRACT.pomodoroStyles,
    ]);
  });

  it('themes gains system; appThemes is exported; UpdateUserDto uses exactly those lists (RD-1a)', () => {
    expect(API_CONTRACT.themes).toEqual(['light', 'dark', 'system']);
    expect(API_CONTRACT.appThemes).toEqual(['classic', 'calm', 'field']);
    expect(constraint(UpdateUserDto, 'theme', 'isIn')).toEqual([
      ...API_CONTRACT.themes,
    ]);
    expect(constraint(UpdateUserDto, 'appTheme', 'isIn')).toEqual([
      ...API_CONTRACT.appThemes,
    ]);
  });

  it('project status and focus bounds come from the contract (R3a)', () => {
    expect(API_CONTRACT.projects.statuses).toEqual([
      'active',
      'finished',
      'archived',
    ]);
    expect(constraint(UpdateProjectDto, 'status', 'isIn')).toEqual([
      ...API_CONTRACT.projects.statuses,
    ]);
    expect(constraint(CreateFocusSessionDto, 'minutes', 'min')).toBe(
      API_CONTRACT.focus.minutesMin,
    );
    expect(constraint(CreateFocusSessionDto, 'minutes', 'max')).toBe(
      API_CONTRACT.focus.minutesMax,
    );
  });

  it('recovery codes: the numbers, messages and RecoverDto limits (FEAT-12a)', () => {
    const R = API_CONTRACT.recovery;
    expect(R.codesPerSet).toBe(10);
    expect(R.codeLength).toBe(16);
    expect(R.messages).toEqual({
      recoverFailed: "That username or email and recovery code don't match.",
      recoverLocked: 'Too many tries. Wait 15 minutes and try again.',
    });
    expect(R.fields).toEqual({
      status: ['total', 'remaining', 'createdAt'],
      createBody: ['currentPassword'],
      created: ['codes', 'createdAt'],
      recoverBody: ['identifier', 'code', 'newPassword'],
      recovered: ['remaining'],
    });
    expect(constraint(RecoverDto, 'code', 'maxLength')).toBe(R.codeInputMax);
    expect(constraint(RecoverDto, 'identifier', 'maxLength')).toBe(
      R.identifierMax,
    );
    expect(R.codeInputMax).toBeGreaterThanOrEqual(19);
    const props = getMetadataStorage()
      .getTargetValidationMetadatas(RecoverDto, '', false, false)
      .map((m) => m.propertyName);
    expect([...new Set(props)].sort()).toEqual(
      [...R.fields.recoverBody].sort(),
    );
  });

  it('email verification: the numbers, messages and routes (FEAT-13a)', () => {
    const E = API_CONTRACT.emailVerification;
    expect(E.linkHours).toBe(24);
    expect(E.requestsPerHour).toBe(3);
    expect(E.linkPath).toBe('/verify-email');
    expect(E.messages.capped).toContain(String(E.requestsPerHour));
    expect(E.fields).toEqual({
      status: ['verified', 'emailEnabled'],
      confirmBody: ['token'],
      confirmed: ['alreadyVerified'],
      resent: ['alreadyVerified'],
    });
    expect(API_CONTRACT.routes.accountEmailVerification).toBe(
      '/users/me/email-verification',
    );
    expect(API_CONTRACT.routes.accountEmailVerificationResend).toBe(
      '/users/me/email-verification/resend',
    );
    expect(API_CONTRACT.routes.authVerifyEmail).toBe('/auth/verify-email');
    expect(constraint(VerifyEmailDto, 'token', 'maxLength')).toBe(E.tokenMax);
    expect(E.tokenMax).toBeGreaterThanOrEqual(43);
  });

  it('password reset: the numbers, messages and DTO limits (FEAT-02a)', () => {
    const P = API_CONTRACT.passwordReset;
    expect(P.linkMinutes).toBe(30);
    expect(P.requestsPerHour).toBe(3);
    expect(P.linkPath).toBe('/reset-password');
    expect(P.messages).toEqual({
      requested: 'If an account uses that email, a reset link is on its way.',
      unavailable: "Email reset isn't available right now.",
      confirmFailed:
        'This reset link is invalid or has expired. Ask for a new one.',
    });
    expect(P.fields).toEqual({
      status: ['emailEnabled'],
      requestBody: ['email'],
      confirmBody: ['token', 'newPassword'],
    });
    expect(API_CONTRACT.routes.authPasswordReset).toBe('/auth/password-reset');
    expect(API_CONTRACT.routes.authPasswordResetRequest).toBe(
      '/auth/password-reset/request',
    );
    expect(API_CONTRACT.routes.authPasswordResetConfirm).toBe(
      '/auth/password-reset/confirm',
    );
    expect(constraint(PasswordResetConfirmDto, 'token', 'maxLength')).toBe(
      P.tokenMax,
    );
    expect(constraint(PasswordResetRequestDto, 'email', 'maxLength')).toBe(
      P.emailMax,
    );
    // A 256-bit base64url token (43 characters) fits.
    expect(P.tokenMax).toBeGreaterThanOrEqual(43);
    const props = (cls: new () => object) => [
      ...new Set(
        getMetadataStorage()
          .getTargetValidationMetadatas(cls, '', false, false)
          .map((m) => m.propertyName),
      ),
    ];
    expect(props(PasswordResetRequestDto)).toEqual([...P.fields.requestBody]);
    expect(props(PasswordResetConfirmDto).sort()).toEqual(
      [...P.fields.confirmBody].sort(),
    );
  });

  it('chat DTOs use the contract limits', () => {
    expect(constraint(SendMessageDto, 'body', 'maxLength')).toBe(
      L.chatMessageMax,
    );
    expect(constraint(SendMessageDto, 'body', 'minLength')).toBe(1);
    expect(constraint(ListMessagesQueryDto, 'limit', 'max')).toBe(
      L.chatMessagesPageMax,
    );
    expect(constraint(AddMemberDto, 'username', 'minLength')).toBe(
      L.usernameMin,
    );
    expect(constraint(AddMemberDto, 'username', 'maxLength')).toBe(
      L.usernameMax,
    );
    expect(
      (constraint(AddMemberDto, 'username', 'matches') as RegExp).source,
    ).toBe(API_CONTRACT.patterns.username);
  });

  it('privileged fields are not part of any client DTO', () => {
    for (const [cls, forbidden] of [
      [CreateUserDto, ['tier', 'role', 'status', 'user_id']],
      [UpdateUserDto, ['tier', 'role', 'status', 'user_id', 'email']],
      [CreateProjectDto, ['user_id']],
      [UpdateProjectDto, ['user_id']],
      [CreateTaskDto, ['user_id']],
      [CreateTaskSubInstanceDto, ['user_id']],
      [UpdateTaskDto, ['task_id', 'user_id', 'deletedAt', 'createdAt']],
      [AddMemberDto, ['user_id', 'project_id', 'added_by']],
      [SendMessageDto, ['user_id', 'project_id', 'id', 'created_at']],
    ] as [new () => object, string[]][]) {
      const props = getMetadataStorage()
        .getTargetValidationMetadatas(cls, '', false, false)
        .map((m) => m.propertyName);
      for (const f of forbidden) expect(props).not.toContain(f);
    }
  });
});
