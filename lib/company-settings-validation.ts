// تحقق إعدادات الشركة الموحد خادمياً (ويُختبر بلا قاعدة بيانات).

export const GRACE_PERIOD_MINUTES_MIN = 0;
export const GRACE_PERIOD_MINUTES_MAX = 120;

export type IntegerValidationResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function validateIntegerInRange(
  value: unknown,
  min: number,
  max: number,
  fieldName: string
): IntegerValidationResult {
  if (value === undefined || value === null || value === '' || typeof value === 'boolean') {
    return { ok: false, error: `${fieldName} مطلوب وأعداداً صحيحة` };
  }
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) {
    return { ok: false, error: `${fieldName} يجب أن تكون عدداً صحيحاً بين ${min} و${max}` };
  }
  return { ok: true, value: n };
}

export function isValidTimeHHMM(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return HHMM_REGEX.test(value);
}

export function timeHHMMToMinutes(value: string): number {
  const match = HHMM_REGEX.exec(value);
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** النهاية بعد البداية (لا تساوٍ) — يشترط الطرفين صيغة HH:MM صالحة. */
export function isEndTimeAfterStart(startTime: string, endTime: string): boolean {
  if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) return false;
  return timeHHMMToMinutes(endTime) > timeHHMMToMinutes(startTime);
}
