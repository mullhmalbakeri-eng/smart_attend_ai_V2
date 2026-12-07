import { formatDateKey, isWeekend, parseDateKey } from './nabd/exceptional-day';

// عدّ أيام العمل (الأحد–الخميس) ضمن فترة شاملة الطرفين — الجمعة والسبت عطلة ولا تُحسب.
// تُستخدم لخصم رصيد الإجازات السنوية المعلّقة والمعتمدة (لا تُعدّل حسابات قديمة).

export function countWorkdaysInclusive(start: Date, end: Date): number {
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  const lastDay = new Date(end);
  lastDay.setHours(0, 0, 0, 0);
  let count = 0;
  let guard = 0;
  while (cursor <= lastDay && guard < 3660) {
    if (!isWeekend(formatDateKey(cursor))) count++;
    cursor.setDate(cursor.getDate() + 1);
    guard++;
  }
  return count;
}

/**
 * تحليل تاريخ مدخل: مفتاح YYYY-MM-DD يُبنى محلياً (لا UTC) حتى لا ينزاح اليوم
 * عند اختلاف المنطقة الزمنية للخادم. غير ذلك يُقبل كتاريخ ISO عام.
 */
export function parseLocalDateInput(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = parseDateKey(value);
    return formatDateKey(parsed) === value ? parsed : null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
