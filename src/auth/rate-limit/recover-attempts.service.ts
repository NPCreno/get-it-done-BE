import { Injectable } from '@nestjs/common';
import { API_CONTRACT } from '../../common/api-contract';
import {
  LoginAttemptsService,
  LoginLockedException,
} from './login-attempts.service';

/**
 * FEAT-12a: the per-identifier lockout for POST /api/auth/recover. The same
 * rules as the login lockout (BUG-08: 5 failures in 15 minutes lock the
 * identifier for 15 minutes, a success clears it, keyed by identifierKey),
 * but its own instance, so its own counters: failed recoveries never lock a
 * login and failed logins never lock recovery. LoginLockedFilter adds the
 * Retry-After header. Logs `recover lockout` only.
 */
@Injectable()
export class RecoverAttemptsService extends LoginAttemptsService {
  protected readonly lockLogLine = 'recover lockout';

  protected lockedError(seconds: number): LoginLockedException {
    return new LoginLockedException(
      seconds,
      API_CONTRACT.recovery.messages.recoverLocked,
    );
  }
}
