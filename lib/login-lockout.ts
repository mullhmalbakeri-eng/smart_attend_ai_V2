// 登录失败锁定 — 纯状态机（实际字段持久化在 Employee 表）。

export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOGIN_LOCK_MINUTES = 15;
export const LOGIN_LOCK_MS = LOGIN_LOCK_MINUTES * 60 * 1000;

export function isLoginLocked(lockedUntil: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!lockedUntil) return false;
  const until = lockedUntil instanceof Date ? lockedUntil : new Date(lockedUntil);
  if (Number.isNaN(until.getTime())) return false;
  return until.getTime() > now.getTime();
}

export function lockRemainingMinutes(lockedUntil: Date, now: Date = new Date()): number {
  return Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / 60000));
}

export interface FailedLoginState {
  failedLoginAttempts: number;
  lockedUntil: Date | null;
}

/**
 * للمحاولة الخاطئة رقم `currentAttempts + 1`:
 * قبل الحد تزداد العدّاد؛ عند بلوغ 5 يُقفل 15 دقيقة ويُصفّر العدّاد لبعد انتهاء القفل.
 */
export function failedLoginState(currentAttempts: number, now: Date = new Date()): FailedLoginState {
  const attempts = Number.isInteger(currentAttempts) && currentAttempts >= 0 ? currentAttempts : 0;
  const nextAttempts = attempts + 1;
  if (nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
    return {
      failedLoginAttempts: 0,
      lockedUntil: new Date(now.getTime() + LOGIN_LOCK_MS),
    };
  }
  return { failedLoginAttempts: nextAttempts, lockedUntil: null };
}
