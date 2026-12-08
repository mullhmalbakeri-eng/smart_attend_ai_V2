import { prisma } from './prisma';
import { computeAttendanceStatus, type AttendanceSettings } from './attendance-logic';
import { formatDateKey, isWeekend } from './nabd/exceptional-day';

// الدالة الواحدة للحاضرين والمتأخرين والغياب والإجازة ليوم واحد — تستخدمها
// لوحة التحكم (/api/dashboard/stats) والتقارير (/api/attendance) والمراقبة
// (نفس مصدر اللوحة) وإحصائيات الحضور (/api/attendance/stats).
// صف الحضور من أول دخول IN لكل موظف نشط فقط؛ الغياب = النشطون − من لديهم دخول − من في إجازة معتمدة
// − من لهم خروج بلا دخول (فئة مستقلة outWithoutIn).
// الوصول المتأخر في يوم إجازة معتمدة أو عطلة (جمعة/سبت) لا يُحسب تأخيراً.

export interface DayAttendanceSummary {
  date: string;
  checkIns: number;
  onTime: number;
  late: number;
  lateExempt: number;
  out: number;
  earlyLeave: number;
  /** من لهم خروج اليوم بلا أي دخول — فئة مستقلة لا تُحسب غياباً */
  outWithoutIn: number;
  /** معدل الحضور %: (من سجّلوا حضوراً اليوم) ÷ (النشطين − المجازين) — انظر computeAttendanceRatePercent */
  attendanceRatePercent: number;
  /** دخول بلا خروج بعد إغلاق نافذة الانصراف: "لم يسجّل انصرافه" (بلا وقت خروج مختلق) */
  missingCheckout: number;
  absent: number;
  onLeave: number;
  activeEmployees: number;
  exceptionalDay: boolean;
  exemptUntilMinutes: number | null;
  lateRatio: number;
  lateThresholdMinutes: number;
  workEndMinutes: number;
  arrivalBuckets: Array<{ startMinutes: number; count: number; exemptCount: number; lateCount: number }>;
}

export function parseHHMMToMinutes(value: string | null | undefined, fallback: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? '');
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h > 23 || m > 59 ? fallback : h * 60 + m;
}

/** آخر يوم عمل (بلا جمعة/سبت) قبل التاريخ المعطى حصراً */
export function previousWorkday(day: Date): Date {
  const cursor = new Date(day);
  cursor.setHours(0, 0, 0, 0);
  do {
    cursor.setDate(cursor.getDate() - 1);
  } while (isWeekend(formatDateKey(cursor)));
  return cursor;
}

/**
 * هل تأخير أول دخول مُعفى؟ نقي وقابل للاختبار:
 * اليوم معتمد استثنائياً + الحالة LATE + (لا سقف = السلوك القديم الكلي،
 * أو الوصول عند السقف أو قبله — السقف شامل، وما بعده يبقى متأخراً).
 */
export function isLateExempt(input: {
  status: string;
  arrivalMinutes: number;
  exceptionalDay: boolean;
  exemptUntilMinutes: number | null;
}): boolean {
  return (
    input.exceptionalDay &&
    input.status === 'LATE' &&
    (input.exemptUntilMinutes === null || input.arrivalMinutes <= input.exemptUntilMinutes)
  );
}

/**
 * معدل الحضور (%) — نقي وقابل للاختبار:
 * (من سجّلوا حضوراً اليوم: دخول أو خروج بلا دخول) ÷ (النشطون − المجازون اليوم)،
 * مقرّباً لأقرب عدد صحيح. مقام صفري أو سالب ⇒ 0.
 */
export function computeAttendanceRatePercent(input: {
  checkIns: number;
  outWithoutIn: number;
  activeEmployees: number;
  onLeave: number;
}): number {
  const denominator = input.activeEmployees - input.onLeave;
  if (denominator <= 0) return 0;
  return Math.round(((input.checkIns + input.outWithoutIn) / denominator) * 100);
}

export type ScanRejectReason =
  | 'TOO_EARLY_CHECKIN'
  | 'CHECKIN_CLOSED'
  | 'ALREADY_COMPLETED'
  | 'TOO_SOON_AFTER_CHECKIN'
  | 'CHECKOUT_WINDOW_CLOSED'
  | 'EARLY_LEAVE_NOT_ALLOWED'
  | 'EARLY_LEAVE_CONFIRMATION_REQUIRED';

export type ScanWindowDecision =
  | { kind: 'IN' }
  | { kind: 'OUT' }
  | {
      kind: 'REJECTED';
      reason: ScanRejectReason;
      message: string;
      requiresConfirmation?: boolean;
    };

function formatMinutesHHMM(minutes: number): string {
  const total = Math.round(minutes);
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

/** الحد الأدنى بين الدخول والخروج (دقائق) */
export const MIN_MINUTES_BETWEEN_IN_OUT = 30;

/**
 * قرار نافذة المسح الوحيد (نقي — يُختبر بلا قاعدة؛ يستخدمه /scan فقط):
 * من ساعة الخادم وسجلات اليوم: IN أو OUT أو رفض بسبب محدد مع رسالة بالوقت المسموح.
 * الحدود شاملة كما يلي: الدخول عند فتح النافذة مسموح وعند نهاية الدوام مرفوض؛
 * الخروج عند إغلاق النافذة مسموح وبعده مرفوض؛ الخروج بعد 30 دقيقة من الدخول مسموح.
 * لا خروج بلا دخول إطلاقاً (أُلغيت القاعدة القديمة).
 */
export function decideScanWindow(input: {
  now: Date;
  settings: AttendanceSettings;
  firstInToday: Date | null;
  hasOutToday: boolean;
  confirmEarlyLeave?: boolean;
}): ScanWindowDecision {
  const { now, settings } = input;
  const workStartMinutes = parseHHMMToMinutes(settings.workStartTime, 9 * 60);
  const workEndMinutes = parseHHMMToMinutes(settings.workEndTime, 17 * 60);
  const opensMinutes = workStartMinutes - (settings.checkInOpensMinutesBefore ?? 60);
  const closesMinutes = workEndMinutes + (settings.checkOutClosesMinutesAfter ?? 240);
  const nowMinutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;

  if (input.hasOutToday) {
    return {
      kind: 'REJECTED',
      reason: 'ALREADY_COMPLETED',
      message: 'لقد أكملت يومك بنجاح — سجلت دخولاً وخروجاً اليوم',
    };
  }

  if (!input.firstInToday) {
    if (nowMinutes < opensMinutes) {
      return {
        kind: 'REJECTED',
        reason: 'TOO_EARLY_CHECKIN',
        message: `تسجيل الحضور يفتح الساعة ${formatMinutesHHMM(opensMinutes)} — لم يحن الوقت بعد`,
      };
    }
    if (nowMinutes >= workEndMinutes) {
      return {
        kind: 'REJECTED',
        reason: 'CHECKIN_CLOSED',
        message: `انتهت فترة تسجيل الدخول عند الساعة ${formatMinutesHHMM(workEndMinutes)}، ولا يمكن تسجيل خروج بلا دخول`,
      };
    }
    return { kind: 'IN' };
  }

  const firstInMinutes =
    input.firstInToday.getHours() * 60 +
    input.firstInToday.getMinutes() +
    input.firstInToday.getSeconds() / 60;
  const earliestOutMinutes = firstInMinutes + MIN_MINUTES_BETWEEN_IN_OUT;
  if (nowMinutes < earliestOutMinutes) {
    return {
      kind: 'REJECTED',
      reason: 'TOO_SOON_AFTER_CHECKIN',
      message: `لا يمكن تسجيل الانصراف قبل الساعة ${formatMinutesHHMM(Math.ceil(earliestOutMinutes))} (بعد 30 دقيقة على الأقل من دخولك)`,
    };
  }
  if (nowMinutes > closesMinutes) {
    return {
      kind: 'REJECTED',
      reason: 'CHECKOUT_WINDOW_CLOSED',
      message: `أُغلق تسجيل الانصراف عند الساعة ${formatMinutesHHMM(closesMinutes)}`,
    };
  }
  if (nowMinutes < workEndMinutes) {
    if (settings.allowEarlyLeave === false) {
      return {
        kind: 'REJECTED',
        reason: 'EARLY_LEAVE_NOT_ALLOWED',
        message: `الانصراف المبكر غير مسموح — يمكنك تسجيل الانصراف من الساعة ${formatMinutesHHMM(workEndMinutes)}`,
      };
    }
    if (!input.confirmEarlyLeave) {
      return {
        kind: 'REJECTED',
        reason: 'EARLY_LEAVE_CONFIRMATION_REQUIRED',
        message: `هذا انصراف مبكر قبل نهاية الدوام (${formatMinutesHHMM(workEndMinutes)}) — أكّد إن كنت تريد تسجيله`,
        requiresConfirmation: true,
      };
    }
  }
  return { kind: 'OUT' };
}

export async function computeDaySummary(
  day: Date,
  settings: AttendanceSettings,
  includeBuckets: boolean,
  scopeEmployeeIds?: number[]
): Promise<DayAttendanceSummary> {
  const start = new Date(day);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const dateKey = formatDateKey(start);
  const weekendDay = isWeekend(dateKey);

  const [activeEmployees, ins, outs, flag, leaves] = await Promise.all([
    prisma.employee.findMany({
      where: { isActive: true, ...(scopeEmployeeIds ? { id: { in: scopeEmployeeIds } } : {}) },
      select: { id: true },
    }),
    prisma.attendance.findMany({
      where: { timestamp: { gte: start, lt: end }, type: 'IN' },
      select: { employeeId: true, timestamp: true, supersededByCorrectionRequestId: true },
      orderBy: { timestamp: 'asc' },
    }),
    prisma.attendance.findMany({
      where: { timestamp: { gte: start, lt: end }, type: 'OUT' },
      select: { employeeId: true, timestamp: true, supersededByCorrectionRequestId: true },
      orderBy: { timestamp: 'asc' },
    }),
    prisma.dayFlag.findUnique({ where: { date: dateKey } }),
    prisma.leaveRequest.findMany({
      where: { status: 'APPROVED', startDate: { lt: end }, endDate: { gte: start } },
      select: { employeeId: true },
    }),
  ]);

  const activeIds = new Set(activeEmployees.map((e) => e.id));
  const exceptionalDay = flag?.status === 'APPROVED';
  const onLeaveIds = new Set(
    leaves.map((l) => l.employeeId).filter((id) => activeIds.has(id))
  );

  // السجلات المستبدَلة بتصحيح معتمد محفوظة للعرض ولا تُعدّ — المعتمد وحده يُحسب
  const firstIn = new Map<number, Date>();
  for (const row of ins) {
    if (!activeIds.has(row.employeeId)) continue;
    if (row.supersededByCorrectionRequestId != null) continue;
    if (!firstIn.has(row.employeeId)) firstIn.set(row.employeeId, row.timestamp);
  }
  const lastOut = new Map<number, Date>();
  for (const row of outs) {
    if (!activeIds.has(row.employeeId)) continue;
    if (row.supersededByCorrectionRequestId != null) continue;
    lastOut.set(row.employeeId, row.timestamp);
  }

  let onTime = 0;
  let late = 0;
  let lateExempt = 0;
  const bucketMap = new Map<number, { count: number; exemptCount: number; lateCount: number }>();
  const exemptCap = flag?.exemptUntilMinutes ?? null;
  for (const [employeeId, ts] of firstIn.entries()) {
    const status = computeAttendanceStatus('IN', ts, settings);
    const arrivalMinutes = ts.getHours() * 60 + ts.getMinutes() + ts.getSeconds() / 60;
    // عند السقف أو قبله معفى، وبعده يبقى متأخراً؛ null = السلوك القديم (كل المتأخرين معفين)
    const exempt = isLateExempt({
      status,
      arrivalMinutes,
      exceptionalDay,
      exemptUntilMinutes: exemptCap,
    });
    // حضور في إجازة معتمدة أو في عطلة أسبوعية: يُسجَّل ولا يُحسب تأخيراً (يُعد في الوقت لسلامة المجموع)
    const notCountedLate = onLeaveIds.has(employeeId) || weekendDay;
    if (status === 'ON_TIME') onTime++;
    else if (status === 'LATE' && exempt) lateExempt++;
    else if (status === 'LATE' && notCountedLate) onTime++;
    else if (status === 'LATE') late++;
    if (includeBuckets) {
      const bucketStart = Math.floor(arrivalMinutes / 10) * 10;
      const bucket = bucketMap.get(bucketStart) ?? { count: 0, exemptCount: 0, lateCount: 0 };
      bucket.count++;
      if (status === 'LATE') bucket.lateCount++;
      if (exempt) bucket.exemptCount++;
      bucketMap.set(bucketStart, bucket);
    }
  }

  let earlyLeave = 0;
  for (const ts of lastOut.values()) {
    if (computeAttendanceStatus('OUT', ts, settings) === 'EARLY_LEAVE') earlyLeave++;
  }

  const checkIns = firstIn.size;
  const lateTotal = late + lateExempt;

  // خروج بلا دخول: لهم OUT اليوم ولا IN — فئة مستقلة؛ لا يدخلون في الغياب
  // (ومن في إجازة معتمدة يُحسب إجازة كما كان فلا يُخصم مرتين)
  const outWithoutInIds = new Set(
    [...lastOut.keys()].filter((id) => !firstIn.has(id) && !onLeaveIds.has(id))
  );

  // دخول بلا خروج بعد إغلاق نافذة الانصراف: "لم يسجّل انصرافه" — لا وقت خروج مختلقاً
  const checkoutCloseAt =
    start.getTime() +
    (parseHHMMToMinutes(settings.workEndTime, 17 * 60) +
      (settings.checkOutClosesMinutesAfter ?? 240)) *
      60000;
  const windowClosed = Date.now() > checkoutCloseAt;
  const missingCheckoutIds = new Set(
    windowClosed
      ? [...firstIn.keys()].filter((id) => !lastOut.has(id) && !onLeaveIds.has(id))
      : []
  );

  const arrivalBuckets: DayAttendanceSummary['arrivalBuckets'] = [];
  if (includeBuckets && bucketMap.size > 0) {
    const starts = [...bucketMap.keys()].sort((a, b) => a - b);
    for (let b = starts[0]; b <= starts[starts.length - 1]; b += 10) {
      const bucket = bucketMap.get(b) ?? { count: 0, exemptCount: 0, lateCount: 0 };
      arrivalBuckets.push({
        startMinutes: b,
        count: bucket.count,
        exemptCount: bucket.exemptCount,
        lateCount: bucket.lateCount,
      });
    }
  }

  return {
    date: dateKey,
    checkIns,
    onTime,
    late,
    lateExempt,
    out: lastOut.size,
    earlyLeave,
    outWithoutIn: outWithoutInIds.size,
    attendanceRatePercent: computeAttendanceRatePercent({
      checkIns,
      outWithoutIn: outWithoutInIds.size,
      activeEmployees: activeIds.size,
      onLeave: onLeaveIds.size,
    }),
    missingCheckout: missingCheckoutIds.size,
    absent: Math.max(0, activeIds.size - checkIns - onLeaveIds.size - outWithoutInIds.size),
    onLeave: onLeaveIds.size,
    activeEmployees: activeIds.size,
    exceptionalDay,
    exemptUntilMinutes: exemptCap,
    lateRatio: checkIns > 0 ? lateTotal / checkIns : 0,
    lateThresholdMinutes:
      parseHHMMToMinutes(settings.workStartTime, 9 * 60) + settings.gracePeriodMinutes,
    workEndMinutes: parseHHMMToMinutes(settings.workEndTime, 17 * 60),
    arrivalBuckets,
  };
}
