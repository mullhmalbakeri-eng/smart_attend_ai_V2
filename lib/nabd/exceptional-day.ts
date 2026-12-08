import { prisma } from '../prisma';
import { formatArabicDayMonth } from '../format';
import {
  getAttendanceSettings,
  computeAttendanceStatus,
  type AttendanceSettings,
} from '../attendance-logic';

// نبض — الطبقة الأولى: اكتشاف اليوم الاستثنائي.
// الدوال النقية (median / mad / computeMinSample / evaluateDay) لا تلمس قاعدة البيانات
// وتُختبر ببيانات مصطنعة في exceptional-day.test.ts.
// النظام يقترح فقط — لا يتخذ أي قرار تلقائي.

export const NABD_CONSTANTS = {
  /** الحد الأدنى المطلق لحجم العينة */
  MIN_SAMPLE_ABSOLUTE: 5,
  /** الحد الأدنى للعينة كنسبة من الموظفين النشطين */
  MIN_SAMPLE_RATIO: 0.3,
  /** عدد أيام العمل المطلوب قبل تفعيل العتبة الديناميكية */
  MIN_HISTORY_WORKDAYS: 14,
  /** العتبة الثابتة عند قِصَر التاريخ */
  FIXED_THRESHOLD: 0.4,
  /** أرضية العتبة الديناميكية */
  HISTORY_FLOOR: 0.3,
  /** مضاعف الانحراف المطلق الوسيطي */
  MAD_MULTIPLIER: 3,
  /** نافذة أيام العمل المستخدمة للعتبة */
  HISTORY_WINDOW: 30,
  /** مدى الرجوع بالايام لجمع أيام العمل السابقة */
  HISTORY_LOOKBACK_DAYS: 120,
  /** فترة التهدئة بين عمليات الفحص لنفس اليوم (خفيف بعد كل مسح) */
  RECHECK_COOLDOWN_MS: 10 * 60 * 1000,
  /** أيام العطلة الأسبوعية: الجمعة (5) والسبت (6) */
  WEEKEND_DAYS: [5, 6],
} as const;

export const NABD_NOTIFICATION_TYPE = 'NABD_SUGGESTED';

export interface DaySample {
  /** yyyy-MM-dd */
  date: string;
  /** عدد الموظفين الذين سجّلوا حضوراً (IN) */
  scannedCount: number;
  /** عدد المتأخرين وفق CompanySettings */
  lateCount: number;
}

export interface NabdEvaluation {
  date: string;
  scannedCount: number;
  lateCount: number;
  lateRatio: number;
  minSample: number;
  sampleOk: boolean;
  threshold: number;
  rule: 'HISTORY' | 'FIXED' | 'NONE';
  historyWorkdays: number;
  suggest: boolean;
  reason: string;
}

/** وسيطي بدون أرقام عشرية زائدة للعرض */
export function formatPercent(ratio: number): number {
  return Math.round(ratio * 100);
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** الانحراف المطلق الوسيطي: median(|x - median(x)|) */
export function mad(values: number[]): number {
  if (values.length === 0) return 0;
  const m = median(values);
  return median(values.map((v) => Math.abs(v - m)));
}

/** حداً أدنى من العينة: max(5, 30% من الموظفين النشطين) */
export function computeMinSample(activeEmployees: number): number {
  const active = Number.isFinite(activeEmployees) ? Math.max(0, activeEmployees) : 0;
  return Math.max(NABD_CONSTANTS.MIN_SAMPLE_ABSOLUTE, Math.ceil(NABD_CONSTANTS.MIN_SAMPLE_RATIO * active));
}

/** yyyy-MM-dd → Date (منتصف الليل المحلي) */
export function parseDateKey(dateKey: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return new Date(NaN);
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setHours(0, 0, 0, 0);
  return date;
}

export function isValidDateKey(dateKey: string): boolean {
  const date = parseDateKey(dateKey);
  if (Number.isNaN(date.getTime())) return false;
  return formatDateKey(date) === dateKey;
}

export function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** يوم عطلة أسبوعية (الجمعة/السبت) — لا يُقترح */
export function isWeekend(dateKey: string): boolean {
  const date = parseDateKey(dateKey);
  if (Number.isNaN(date.getTime())) return false;
  const day = date.getDay();
  return day === 5 || day === 6; // الجمعة (5) والسبت (6)
}

function dayRange(dateKey: string): { start: Date; end: Date } {
  const start = parseDateKey(dateKey);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

/**
 * (موظف|يوم) له تصحيح دخول معتمد — يُستبعد ذلك اليوم لهذا الموظف من خطوط الأساس
 * عند الجلب فقط (الأصلي والمصحح معاً)، دون تغيير أي دالة نقية.
 */
async function approvedCorrectionDayKeys(from: Date, to: Date): Promise<Set<string>> {
  const reqs = await prisma.attendanceCorrectionRequest.findMany({
    where: { status: 'APPROVED', type: 'IN', date: { gte: from, lt: to } },
    select: { employeeId: true, date: true },
  });
  return new Set(reqs.map((r) => `${r.employeeId}|${formatDateKey(r.date)}`));
}

/**
 * القلب النقي: يقرّر هل يُقترح اليوم أم لا.
 *
 * @param sample عينة اليوم (من سجّلوا حضوراً + المتأخرون)
 * @param ctx    activeEmployees: عدد الموظفين النشطين
 *               historyRatios: نسب التأخير لأيام العمل السابقة مرتبة من الأقدم للأحدث
 *                              (بدون اليوم الحالي، وبلا أيام العطلة/بدون حضور)
 */
export function evaluateDay(
  sample: DaySample,
  ctx: { activeEmployees: number; historyRatios: number[] }
): NabdEvaluation {
  const scannedCount = Math.max(0, Math.floor(sample.scannedCount || 0));
  const lateCount = Math.min(scannedCount, Math.max(0, Math.floor(sample.lateCount || 0)));
  const lateRatio = scannedCount > 0 ? lateCount / scannedCount : 0;
  const minSample = computeMinSample(ctx.activeEmployees);
  const sampleOk = scannedCount >= minSample;
  const historyRatios = (ctx.historyRatios || []).filter((r) => Number.isFinite(r));
  const historyWorkdays = historyRatios.length;

  const base = {
    date: sample.date,
    scannedCount,
    lateCount,
    lateRatio,
    minSample,
    sampleOk,
    historyWorkdays,
  };

  // يوم عطلة: لا يُقترح مهما كانت النسب
  if (isWeekend(sample.date)) {
    return { ...base, threshold: 0, rule: 'NONE', suggest: false, reason: 'عطلة أسبوعية' };
  }

  // يوم بلا حضور (عطلة رسمية أو بلا مسح) — لا يُقترح
  if (scannedCount === 0) {
    return { ...base, threshold: 0, rule: 'NONE', suggest: false, reason: 'لا يوجد حضور في هذا اليوم' };
  }

  // عينة أصغر من الحد الأدنى: لا يُقترح شيء
  if (!sampleOk) {
    return {
      ...base,
      threshold: 0,
      rule: 'NONE',
      suggest: false,
      reason: `عينة غير كافية (${scannedCount} من الحد الأدنى ${minSample})`,
    };
  }

  const window = historyRatios.slice(-NABD_CONSTANTS.HISTORY_WINDOW);
  let threshold: number;
  let rule: 'HISTORY' | 'FIXED';

  if (historyWorkdays >= NABD_CONSTANTS.MIN_HISTORY_WORKDAYS) {
    // تاريخ كافٍ: عتبة = max(0.30, الوسيط + 3×MAD لنسب آخر 30 يوم عمل)
    threshold = Math.max(
      NABD_CONSTANTS.HISTORY_FLOOR,
      median(window) + NABD_CONSTANTS.MAD_MULTIPLIER * mad(window)
    );
    rule = 'HISTORY';
  } else {
    // تاريخ قصير: العتبة الثابتة فقط
    threshold = NABD_CONSTANTS.FIXED_THRESHOLD;
    rule = 'FIXED';
  }

  const suggest = lateRatio >= threshold;
  const pct = formatPercent(lateRatio);
  const thresholdPct = formatPercent(threshold);

  return {
    ...base,
    threshold,
    rule,
    suggest,
    reason: suggest
      ? `النسبة ${pct}% تساوٍ أو تتجاوز العتبة ${thresholdPct}%`
      : `النسبة ${pct}% أقل من العتبة ${thresholdPct}%`,
  };
}

// ---------------------------------------------------------------------------
// طبقة قاعدة البيانات (غير نقية — تُستخدم من runNabdForDate والسكربتات)
// ---------------------------------------------------------------------------

export async function getActiveEmployeeCount(): Promise<number> {
  return prisma.employee.count({ where: { isActive: true } });
}

/**
 * عينة يوم واحد: أول حضور (IN) لكل موظف نشط في هذا اليوم،
 * مع إعادة حساب التأخير حسب CompanySettings.
 */
export async function getDaySample(
  dateKey: string,
  settings: AttendanceSettings
): Promise<DaySample> {
  const { start, end } = dayRange(dateKey);
  const rows = await prisma.attendance.findMany({
    where: {
      type: 'IN',
      timestamp: { gte: start, lt: end },
      employee: { isActive: true },
      // السجلات المصححة المعتمدة مستبعدة من خطوط الأساس (الجلب فقط — الدوال النقية كما هي)
      correctionRequestId: null,
    },
    select: { employeeId: true, timestamp: true },
    orderBy: { timestamp: 'asc' },
  });

  const correctedKeys = await approvedCorrectionDayKeys(start, end);
  const firstPerEmployee = new Map<number, Date>();
  for (const row of rows) {
    if (correctedKeys.has(`${row.employeeId}|${dateKey}`)) continue;
    if (!firstPerEmployee.has(row.employeeId)) firstPerEmployee.set(row.employeeId, row.timestamp);
  }

  let lateCount = 0;
  for (const timestamp of firstPerEmployee.values()) {
    if (computeAttendanceStatus('IN', timestamp, settings) === 'LATE') lateCount++;
  }

  return { date: dateKey, scannedCount: firstPerEmployee.size, lateCount };
}

/**
 * نسب التأخير لأيام العمل السابقة قبل تاريخ معيّن (مرتبة من الأقدم للأحدث).
 * الأيام بلا حضور (عطلات) مستثناة ولا تدخل الأساس التاريخي.
 */
export async function getPriorWorkdayRatios(
  beforeDateKey: string,
  settings: AttendanceSettings
): Promise<number[]> {
  const { start } = dayRange(beforeDateKey);
  const from = new Date(start);
  from.setDate(from.getDate() - NABD_CONSTANTS.HISTORY_LOOKBACK_DAYS);

  const rows = await prisma.attendance.findMany({
    where: {
      type: 'IN',
      timestamp: { gte: from, lt: start },
      employee: { isActive: true },
      // السجلات المصححة المعتمدة مستبعدة من خطوط الأساس (الجلب فقط — الدوال النقية كما هي)
      correctionRequestId: null,
    },
    select: { employeeId: true, timestamp: true },
    orderBy: { timestamp: 'asc' },
  });

  // أول حضور لكل موظف في كل يوم — مع استبعاد أيام التصحيح المعتمد لموظفيها
  const correctedKeys = await approvedCorrectionDayKeys(from, start);
  const byDay = new Map<string, Map<number, Date>>();
  for (const row of rows) {
    const key = formatDateKey(row.timestamp);
    if (correctedKeys.has(`${row.employeeId}|${key}`)) continue;
    let day = byDay.get(key);
    if (!day) {
      day = new Map();
      byDay.set(key, day);
    }
    if (!day.has(row.employeeId)) day.set(row.employeeId, row.timestamp);
  }

  const ratios: { date: string; ratio: number }[] = [];
  for (const [date, employees] of byDay) {
    if (isWeekend(date)) continue; // أيام العطلة لا تدخل الأساس
    let late = 0;
    for (const timestamp of employees.values()) {
      if (computeAttendanceStatus('IN', timestamp, settings) === 'LATE') late++;
    }
    ratios.push({ date, ratio: employees.size > 0 ? late / employees.size : 0 });
  }

  ratios.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return ratios.map((r) => r.ratio);
}

export type NabdRunResult = {
  date: string;
  suggested: boolean;
  reason: string;
  evaluation?: NabdEvaluation;
  flag?: {
    date: string;
    scannedCount: number;
    lateCount: number;
    lateRatio: number;
    status: string;
    createdAt: Date;
  };
  skipped?: 'exists' | 'recent';
};

/** آخر وقت فحص لكل يوم (تهدئة خفيفة بعد كل مسح) */
const lastCheckedAt = new Map<string, number>();

/**
 * صيغة اليوم المعني عربياً بلا فواصل: "الأحد 8 نوفمبر".
 * التنفيذ الموحّد في lib/format (formatArabicDayMonth) — يُعاد تصديرها هنا لتوافق المستهلكين.
 */
export const formatArabicDay = formatArabicDayMonth;

/**
 * السقف المقترح لإعفاء المتأخرين في اليوم الاستثنائي من أول دخول للمتأخرين ذلك اليوم:
 * median + 3*max(1.4826*MAD, 10)، مقرّباً للأعلى لأقرب 5 دقائق. null إن لم يوجد متأخرون.
 * الوصول عند السقف أو قبله معفى، وبعده يبقى متأخراً (عند اعتماد اليوم).
 */
export function suggestExemptCap(lateArrivalMinutes: number[]): number | null {
  const values = lateArrivalMinutes.filter((v) => Number.isFinite(v));
  if (values.length === 0) return null;
  const cap = median(values) + 3 * Math.max(1.4826 * mad(values), 10);
  return Math.ceil(cap / 5) * 5;
}

/** رسالة الإشعار (ملاحظة وليست اتهاماً) — تذكر تاريخ اليوم المعني صراحة لا "اليوم" */
export function buildNabdMessage(lateRatio: number, dateKey?: string): string {
  const when =
    dateKey && isValidDateKey(dateKey) ? ` يوم ${formatArabicDay(dateKey)}` : ' اليوم';
  return `لوحظ أن ${formatPercent(lateRatio)}% من الفريق تأخروا${when}. هل تعتمده يوماً استثنائياً؟`;
}

/**
 * يفحص يوماً واحداً ويُنشئ DayFlag بحالة SUGGESTED مرة واحدة لكل يوم،
 * ثم يرسل Notification لكل الأدمن. لا يقرّر شيئاً تلقائياً.
 *
 * يُستدعى بعد كل مسح حضور ناجح (خفيف، يتخطى إن كان اليوم مفحوصاً مؤخراً).
 */
export async function runNabdForDate(
  dateKey: string = formatDateKey(new Date()),
  options: { force?: boolean } = {}
): Promise<NabdRunResult> {
  if (!isValidDateKey(dateKey)) {
    return { date: dateKey, suggested: false, reason: 'تاريخ غير صالح' };
  }

  // مرة واحدة لكل يوم: إن وُجد flag مسبقاً لا يُعاد فحصه
  const existing = await prisma.dayFlag.findUnique({ where: { date: dateKey } });
  if (existing) {
    return { date: dateKey, suggested: false, reason: 'اليوم مفحوص مسبقاً', skipped: 'exists', flag: existing };
  }

  // تهدئة: يتخطى إن كان اليوم مفحوصاً مؤخراً (إلا بـ force — للـ backfill)
  const now = Date.now();
  const previous = lastCheckedAt.get(dateKey);
  if (!options.force && previous && now - previous < NABD_CONSTANTS.RECHECK_COOLDOWN_MS) {
    return { date: dateKey, suggested: false, reason: 'تم فحص اليوم مؤخراً', skipped: 'recent' };
  }
  lastCheckedAt.set(dateKey, now);

  const settings = await getAttendanceSettings();
  const [activeEmployees, sample, historyRatios] = await Promise.all([
    getActiveEmployeeCount(),
    getDaySample(dateKey, settings),
    getPriorWorkdayRatios(dateKey, settings),
  ]);

  const evaluation = evaluateDay(sample, { activeEmployees, historyRatios });

  if (!evaluation.suggest) {
    return { date: dateKey, suggested: false, reason: evaluation.reason, evaluation };
  }

  // السقف المقترح من أول دخول للمتأخرين الفعليين ذلك اليوم (يُخزَّن مع الاقتراح)
  const dayStart = parseDateKey(dateKey);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  const dayInRows = await prisma.attendance.findMany({
    where: { type: 'IN', timestamp: { gte: dayStart, lt: dayEnd }, employee: { isActive: true }, correctionRequestId: null },
    select: { employeeId: true, timestamp: true },
    orderBy: { timestamp: 'asc' },
  });
  const correctedKeys = await approvedCorrectionDayKeys(dayStart, dayEnd);
  const firstInByEmployee = new Map<number, Date>();
  for (const row of dayInRows) {
    if (correctedKeys.has(`${row.employeeId}|${dateKey}`)) continue;
    if (!firstInByEmployee.has(row.employeeId)) firstInByEmployee.set(row.employeeId, row.timestamp);
  }
  const lateArrivalMinutes = [...firstInByEmployee.values()]
    .filter((ts) => computeAttendanceStatus('IN', ts, settings) === 'LATE')
    .map((ts) => ts.getHours() * 60 + ts.getMinutes() + ts.getSeconds() / 60);
  const suggestedCap = suggestExemptCap(lateArrivalMinutes);

  // إنشاء الاقتراح (مرة واحدة) — قد يسبقنا مسح آخر فيُلتقط P2002
  let flag;
  try {
    flag = await prisma.dayFlag.create({
      data: {
        date: dateKey,
        scannedCount: evaluation.scannedCount,
        lateCount: evaluation.lateCount,
        lateRatio: evaluation.lateRatio,
        status: 'SUGGESTED',
        exemptUntilMinutes: suggestedCap,
      },
    });
  } catch (error) {
    const conflict =
      error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002';
    if (!conflict) throw error;
    const raced = await prisma.dayFlag.findUnique({ where: { date: dateKey } });
    if (raced) {
      return { date: dateKey, suggested: false, reason: 'اليوم مفحوص مسبقاً', skipped: 'exists', flag: raced, evaluation };
    }
    throw error;
  }

  // إشعار لكل أدمن مرة واحدة فقط لنفس الحدث (فحص بالتطبيق قبل الإدراج، بلا migration):
  // إن وُجدت نسخة سابقة لهذا المستلم بنفس النوع والرسالة (نفس اليوم والنسبة) لا تُكرَّر.
  const admins = await prisma.employee.findMany({
    where: { role: 'ADMIN', isActive: true },
    select: { id: true },
  });
  if (admins.length > 0) {
    const message = buildNabdMessage(evaluation.lateRatio, dateKey);
    const alreadyNotified = await prisma.notification.findMany({
      where: {
        userId: { in: admins.map((a) => a.id) },
        type: NABD_NOTIFICATION_TYPE,
        message,
      },
      select: { userId: true },
    });
    const alreadyNotifiedIds = new Set(alreadyNotified.map((n) => n.userId));
    const targets = admins.filter((admin) => !alreadyNotifiedIds.has(admin.id));
    if (targets.length > 0) {
      await prisma.notification.createMany({
        data: targets.map((admin) => ({
          userId: admin.id,
          type: NABD_NOTIFICATION_TYPE,
          message,
          link: '/dashboard',
          dayFlagDate: dateKey,
        })),
      });
    }
  }

  return { date: dateKey, suggested: true, reason: evaluation.reason, evaluation, flag };
}
