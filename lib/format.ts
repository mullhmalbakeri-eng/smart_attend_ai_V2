// تنسيق موحّد للواجهة كلها: التاريخ والوقت والأرقام والمدد.
// — الأرقام لاتينية (0-9) في كل مكان عبر numberingSystem: 'latn'.
// — مصدر واحد لكل صيغة؛ أي عرض جديد يستخدم هذه الدوال فقط.

const ARABIC_LOCALE = 'ar-EG';

function minutesPart(totalMinutes: number): string {
  if (totalMinutes === 1) return 'دقيقة واحدة';
  if (totalMinutes === 2) return 'دقيقتان';
  if (totalMinutes >= 3 && totalMinutes <= 10) return `${totalMinutes} دقائق`;
  return `${totalMinutes} دقيقة`;
}

function hoursPart(totalHours: number): string {
  if (totalHours === 1) return 'ساعة واحدة';
  if (totalHours === 2) return 'ساعتان';
  if (totalHours >= 3 && totalHours <= 10) return `${totalHours} ساعات`;
  return `${totalHours} ساعة`;
}

/**
 * مدة بالدقائق بصيغة عربية سليمة: "5 ساعات و3 دقائق"، "ساعة واحدة"، "دقيقتان".
 * أقل من ساعة: دقائق فقط. القيم الكسرية تُقرَّب للدقيقة الأقرب (عرض فقط).
 * السالب يُعرض ببادئة ناقص، وغير المحدد يعود "0 دقيقة".
 */
export function formatDurationMinutes(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes)) return '0 دقيقة';
  const rounded = Math.round(totalMinutes);
  const sign = rounded < 0 ? '−' : '';
  const abs = Math.abs(rounded);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  if (hours === 0) return `${sign}${minutesPart(minutes)}`;
  if (minutes === 0) return `${sign}${hoursPart(hours)}`;
  return `${sign}${hoursPart(hours)} و${minutesPart(minutes)}`;
}

/** إزالة علامات الاتجاه الخفية (RLM/LRM) التي تضيفها Intl العربية حول الفواصل */
function stripBidiMarks(text: string): string {
  return [...text].filter((ch) => { const c = ch.charCodeAt(0); return c !== 0x200e && c !== 0x200f; }).join('');
}

function toLocalDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(value);
}

/** تاريخ كامل: "الأحد، 8 نوفمبر 2026" — لعناوين التقارير والبطاقات. يقبل مفتاح YYYY-MM-DD أو Date. */
export function formatArabicDate(value: string | Date): string {
  return stripBidiMarks(new Intl.DateTimeFormat(ARABIC_LOCALE, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    numberingSystem: 'latn',
  }).format(toLocalDate(value)));
}

/** تاريخ مختصر: "08/11/2026" — للجداول والقوائم. يقبل مفتاح YYYY-MM-DD أو Date/ISO. */
export function formatArabicDateShort(value: string | Date): string {
  return stripBidiMarks(new Intl.DateTimeFormat(ARABIC_LOCALE, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    numberingSystem: 'latn',
  }).format(toLocalDate(value)));
}

/** يوم وشهر بلا سنة: "الأحد 8 نوفمبر" — لرسائل الإشعارات (مفتاح YYYY-MM-DD). */
export function formatArabicDayMonth(dateKey: string): string {
  const date = toLocalDate(dateKey);
  const weekday = new Intl.DateTimeFormat(ARABIC_LOCALE, {
    weekday: 'long',
    numberingSystem: 'latn',
  }).format(date);
  const day = new Intl.DateTimeFormat(ARABIC_LOCALE, {
    day: 'numeric',
    numberingSystem: 'latn',
  }).format(date);
  const month = new Intl.DateTimeFormat(ARABIC_LOCALE, {
    month: 'long',
    numberingSystem: 'latn',
  }).format(date);
  return `${weekday} ${day} ${month}`;
}

/** وقت ساعة بساعة/دقيقة/ثانية بنظام 12 ساعة: "8:49:39 م". */
export function formatClockTime(value: Date | string | number): string {
  const date = value instanceof Date ? value : new Date(value);
  return stripBidiMarks(new Intl.DateTimeFormat(ARABIC_LOCALE, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    numberingSystem: 'latn',
  }).format(date));
}

/** تاريخ ووقت معاً للطوابع الزمنية في القوائم: "08/11/2026، 8:49:39 م". */
export function formatDateTimeArabic(value: Date | string | number): string {
  const date = value instanceof Date ? value : new Date(value);
  return stripBidiMarks(new Intl.DateTimeFormat(ARABIC_LOCALE, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    numberingSystem: 'latn',
  }).format(date));
}

/** أرقام موحدة بأرقام لاتينية وفواصل آلاف: 12345 → "12,345". */
export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

