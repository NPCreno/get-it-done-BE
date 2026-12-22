import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { InternalSecretGuard } from './internal-secret.guard';

const ctx = (headers: Record<string, string>) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  }) as unknown as ExecutionContext;

describe('InternalSecretGuard (OPS-11)', () => {
  const guard = new InternalSecretGuard();
  afterEach(() => delete process.env.INTERNAL_API_SECRET);

  it('refuses everyone when INTERNAL_API_SECRET is not set', () => {
    expect(() => guard.canActivate(ctx({ 'x-internal-secret': '' }))).toThrow(
      ForbiddenException,
    );
  });

  it('refuses a missing or wrong secret, allows the right one', () => {
    process.env.INTERNAL_API_SECRET = 'right-secret';
    expect(() => guard.canActivate(ctx({}))).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(ctx({ 'x-internal-secret': 'wrong-secret' })),
    ).toThrow(ForbiddenException);
    expect(guard.canActivate(ctx({ 'x-internal-secret': 'right-secret' }))).toBe(
      true,
    );
  });
});
