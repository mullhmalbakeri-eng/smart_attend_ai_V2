import assert from 'node:assert/strict';
import {
  LOGIN_LOCK_MINUTES,
  LOGIN_LOCK_MS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  failedLoginState,
  isLoginLocked,
  lockRemainingMinutes,
} from './login-lockout';

// اختبارات قفل الدخول — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/login-lockout.test.ts

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL - ${name}:`, err);
  }
}

test('5 attempts + 15 minutes constants', () => {
  assert.equal(MAX_FAILED_LOGIN_ATTEMPTS, 5);
  assert.equal(LOGIN_LOCK_MINUTES, 15);
  assert.equal(LOGIN_LOCK_MS, 15 * 60 * 1000);
});

test('1st-4th wrong attempts increment, no lock', () => {
  let attempts = 0;
  for (let i = 1; i <= 4; i++) {
    const state = failedLoginState(attempts);
    assert.equal(state.failedLoginAttempts, i);
    assert.equal(state.lockedUntil, null);
    attempts = state.failedLoginAttempts;
  }
});

test('5th wrong attempt locks for 15 minutes and resets counter for after expiry', () => {
  const now = new Date('2026-12-08T10:00:00Z');
  const state = failedLoginState(4, now); // المحاولة الخاطئة رقم 5
  assert.equal(state.failedLoginAttempts, 0);
  assert.ok(state.lockedUntil);
  assert.equal(state.lockedUntil!.getTime(), now.getTime() + LOGIN_LOCK_MS);
  assert.ok(isLoginLocked(state.lockedUntil, new Date(now.getTime() + 14 * 60 * 1000)));
  assert.ok(!isLoginLocked(state.lockedUntil, new Date(now.getTime() + 15 * 60 * 1000)));
});

test('attempt 6 path after reset starts counting again', () => {
  const afterUnlock = failedLoginState(0); // المحاولة الخاطئة بعد انتهاء القفل
  assert.equal(afterUnlock.failedLoginAttempts, 1);
  assert.equal(afterUnlock.lockedUntil, null);
});

test('locked checks safe inputs + remaining minutes', () => {
  const now = new Date('2026-12-08T10:00:00Z');
  assert.ok(!isLoginLocked(null, now));
  assert.ok(!isLoginLocked(undefined, now));
  assert.ok(!isLoginLocked('garbage', now));
  assert.ok(isLoginLocked(new Date(now.getTime() + 1), now));
  assert.equal(lockRemainingMinutes(new Date(now.getTime() + 15 * 60 * 1000), now), 15);
  assert.equal(lockRemainingMinutes(new Date(now.getTime() + 1), now), 1);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
