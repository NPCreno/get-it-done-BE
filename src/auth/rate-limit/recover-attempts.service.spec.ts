/** FEAT-12a: the recover lockout has the login rules but its own counters. */
import { HttpStatus } from '@nestjs/common';
import {
  LoginAttemptsService,
  LoginLockedException,
} from './login-attempts.service';
import { RecoverAttemptsService } from './recover-attempts.service';

describe('RecoverAttemptsService (FEAT-12a)', () => {
  it('5 failures lock with the recover message; login is untouched', () => {
    const login = new LoginAttemptsService();
    const recover = new RecoverAttemptsService();
    for (let i = 0; i < 5; i++) recover.recordFailure('k');
    expect(login.lockedForSeconds('k')).toBe(0);
    expect(() => login.assertNotLocked('k')).not.toThrow();
    let err: unknown;
    try {
      recover.assertNotLocked('k');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(LoginLockedException);
    const locked = err as LoginLockedException;
    expect(locked.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(locked.getResponse()).toEqual({
      statusCode: 429,
      message: 'Too many tries. Wait 15 minutes and try again.',
    });
    expect(locked.retryAfterSeconds).toBe(15 * 60);
  });

  it('login failures never lock recovery; a success clears', () => {
    const login = new LoginAttemptsService();
    const recover = new RecoverAttemptsService();
    for (let i = 0; i < 5; i++) login.recordFailure('k');
    expect(() => recover.assertNotLocked('k')).not.toThrow();
    for (let i = 0; i < 4; i++) recover.recordFailure('k');
    recover.clear('k');
    recover.recordFailure('k');
    expect(recover.lockedForSeconds('k')).toBe(0);
    // the login message is unchanged
    expect(() => login.assertNotLocked('k')).toThrow(
      /Too many failed attempts for this account/,
    );
  });
});
