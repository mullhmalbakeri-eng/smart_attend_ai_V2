import { prisma } from './prisma';
import { parseHHMMToMinutes } from './day-summary';
import { formatDateKey, isWeekend, parseDateKey } from './nabd/exceptional-day';
import type { AttendanceSettings } from './attendance-logic';
import type { CorrectionEligibilityInput } from './correction-eligibility';

// جلب مدخلات الأهلية من القاعدة (طبقة الجلب فقط — القرار نفسه نقي في correction-eligibility)
export async function buildCorrectionEligibilityInput(
  employeeId: number,
  dateKey: string,
  settings: AttendanceSettings,
  opts: {
    inRequested: Date | null;
    outRequested: Date | null;
    excludeRequestId?: number;
  }
): Promise<CorrectionEligibilityInput> {
  const dayStart = parseDateKey(dateKey);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  const monthStart = parseDateKey(`${dateKey.slice(0, 8)}01`);
  const nextMonth = new Date(monthStart);
  nextMonth.setMonth(nextMonth.getMonth() + 1);
  const exclude = opts.excludeRequestId ? { id: { not: opts.excludeRequestId } } : {};

  const [dayRecords, approvedLeave, pendingOtherCount, approvedExists, rejectedCount, monthlyCount] =
    await Promise.all([
      prisma.attendance.findMany({
        where: {
          employeeId,
          timestamp: { gte: dayStart, lt: dayEnd },
          supersededByCorrectionRequestId: null,
        },
        select: { type: true, timestamp: true },
        orderBy: { timestamp: 'asc' },
      }),
      prisma.leaveRequest.findFirst({
        where: {
          employeeId,
          status: 'APPROVED',
          startDate: { lt: dayEnd },
          endDate: { gte: dayStart },
        },
        select: { id: true },
      }),
      prisma.attendanceCorrectionRequest.count({
        where: { employeeId, date: dayStart, status: 'PENDING', ...exclude },
      }),
      prisma.attendanceCorrectionRequest.findFirst({
        where: { employeeId, date: dayStart, status: 'APPROVED', ...exclude },
        select: { id: true },
      }),
      prisma.attendanceCorrectionRequest.count({
        where: { employeeId, date: dayStart, status: 'REJECTED', ...exclude },
      }),
      prisma.attendanceCorrectionRequest.count({
        where: {
          employeeId,
          date: { gte: monthStart, lt: nextMonth },
          ...exclude,
        },
      }),
    ]);

  const firstIn = dayRecords.find((r) => r.type === 'IN')?.timestamp ?? null;
  const lastOut = [...dayRecords].reverse().find((r) => r.type === 'OUT')?.timestamp ?? null;

  return {
    now: new Date(),
    dateKey,
    todayKey: formatDateKey(new Date()),
    firstIn,
    lastOut,
    resultingIn: opts.inRequested ?? firstIn,
    resultingOut: opts.outRequested ?? lastOut,
    inRequested: opts.inRequested,
    outRequested: opts.outRequested,
    isWeekend: isWeekend(dateKey),
    isOnLeave: approvedLeave !== null,
    hasAnyRecords: dayRecords.length > 0,
    pendingOtherCount,
    approvedExists: approvedExists !== null,
    rejectedCount,
    monthlyCount,
    workStartMinutes: parseHHMMToMinutes(settings.workStartTime, 9 * 60),
    graceMinutes: settings.gracePeriodMinutes,
    workEndMinutes: parseHHMMToMinutes(settings.workEndTime, 17 * 60),
    checkInOpensMinutesBefore: settings.checkInOpensMinutesBefore ?? 60,
    checkOutClosesMinutesAfter: settings.checkOutClosesMinutesAfter ?? 240,
    monthlyLimit: settings.correctionMonthlyLimit ?? 3,
    deadlineDays: settings.correctionDeadlineDays ?? 3,
  };
}

export function correctionRejectStatus(reason: string): number {
  return reason === 'ALREADY_HAS_REQUEST' ||
    reason === 'RETRY_USED' ||
    reason === 'MONTHLY_LIMIT_REACHED'
    ? 409
    : 400;
}
