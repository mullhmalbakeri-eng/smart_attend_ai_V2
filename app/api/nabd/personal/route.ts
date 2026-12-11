import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import {
  buildArrivalsFromRows,
  evaluatePersonalDay,
  evaluateRecent,
  type PersonalRhythmInput,
} from '@/lib/nabd/personal-rhythm';
import { formatDateKey, isValidDateKey, parseDateKey } from '@/lib/nabd/exceptional-day';
import {
  activeIdsExcludingLeave,
  approvedLeaveIdsOnDate,
  attendanceRowsExcludingLeaveDay,
} from '../leave-filter';

// نبض — الطبقة الثانية: إيقاع الموظف الشخصي (للأدمن فقط — middleware يمنع /api/nabd لغير الأدمن،
// وهذا الفحص دفاع إضافي بنفس أسلوب بقية مسارات nabd).
// قراءة فقط: لا تغيّر حالات الحضور الرسمية ولا الإحصائيات ولا تكتب أي شيء.
async function getAdminSession(request: NextRequest) {
  const authToken = request.cookies.get('auth-token')?.value;
  const session = authToken ? await verifySession(authToken) : null;
  if (!session) return null;
  if (session.role?.toUpperCase() !== 'ADMIN') return null;
  return session;
}

function formatMinutes(minutes: number): string {
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function parseHHMM(value: string | null | undefined, fallbackMinutes: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? '');
  if (!match) return fallbackMinutes;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return fallbackMinutes;
  return h * 60 + m;
}

// GET /api/nabd/personal?date=YYYY-MM-DD (الافتراضي اليوم) — للأدمن فقط
// استعلام واحد للحضور (يغطي ~60 يوم عمل خلفياً من اليوم المطلوب) + DayFlag المعتمد
// + الإجازات المعتمدة، ثم الحساب النقي في الذاكرة عبر lib/nabd/personal-rhythm.
export async function GET(request: NextRequest) {
  try {
    const session = await getAdminSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get('date');
    const date = dateParam ?? formatDateKey(new Date());
    if (!isValidDateKey(date)) {
      return NextResponse.json({ error: 'تاريخ غير صحيح' }, { status: 400 });
    }

    // نافذة الاستعلام: من ٩٥ يوماً تقويمياً قبل اليوم المطلوب حتى نهايته —
    // تغطي بأمان خط أساس ٤٠ يوم عمل + نافذة آخر ٥ أيام عمل (٤٥ يوم عمل ≈ ٦٣ يوماً تقويمياً).
    const endExclusive = parseDateKey(date);
    endExclusive.setDate(endExclusive.getDate() + 1);
    const from = parseDateKey(date);
    from.setDate(from.getDate() - 95);

    const [employees, settings, attendanceRows, approvedFlags, approvedLeaves, approvedCorrections] = await Promise.all([
      prisma.employee.findMany({
        where: { isActive: true },
        orderBy: { id: 'asc' },
        select: { id: true, name: true },
      }),
      prisma.companySettings.findFirst({
        select: { workEndTime: true },
      }),
      prisma.attendance.findMany({
        where: {
          type: 'IN',
          timestamp: { gte: from, lt: endExclusive },
          employee: { isActive: true },
          // السجلات المصححة المعتمدة مستبعدة من خطوط الأساس
          correctionRequestId: null,
        },
        select: { employeeId: true, timestamp: true, lateReason: true },
        orderBy: { timestamp: 'asc' },
      }),
      prisma.dayFlag.findMany({
        where: {
          status: 'APPROVED',
          date: { gte: formatDateKey(from), lte: date },
        },
        select: { date: true },
      }),
      prisma.leaveRequest.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lt: endExclusive },
          endDate: { gte: from },
        },
        select: { employeeId: true, startDate: true, endDate: true },
      }),
      prisma.attendanceCorrectionRequest.findMany({
        where: {
          status: 'APPROVED',
          type: 'IN',
          date: { gte: from, lt: endExclusive },
        },
        select: { employeeId: true, date: true },
      }),
    ]);

    // أيام التصحيح المعتمد تُستبعد لموظفيها من خط الأساس (عند الجلب فقط)
    const correctedKeys = new Set(
      approvedCorrections.map((c) => `${c.employeeId}|${formatDateKey(c.date)}`)
    );
    const baselineRows = attendanceRows.filter(
      (row) => !correctedKeys.has(`${row.employeeId}|${formatDateKey(row.timestamp)}`)
    );

    // استبعاد اليوم المُقيَّم للموظفين المجازين إجازة معتمدة — لا يُقيَّم الموظف في يوم إجازته
    const onLeaveToday = approvedLeaveIdsOnDate(date, approvedLeaves);
    const visibleBaselineRows = attendanceRowsExcludingLeaveDay(baselineRows, date, onLeaveToday);

    // أول IN فقط لكل موظف في كل يوم (الدالة النقية تفرضها أيضاً عبر buildArrivalsFromRows)
    const arrivals = buildArrivalsFromRows(
      visibleBaselineRows.map((row) => ({
        employeeId: row.employeeId,
        dateKey: formatDateKey(row.timestamp),
        type: 'IN',
        minutes:
          row.timestamp.getHours() * 60 +
          row.timestamp.getMinutes() +
          row.timestamp.getSeconds() / 60,
      }))
    );

    // سبب التأخير المختار من الموظف لأول دخول له في اليوم المُقيَّم (عرض للمدير فقط)
    const targetLateReasonById = new Map<number, string | null>();
    for (const row of attendanceRows) {
      if (formatDateKey(row.timestamp) === date && !targetLateReasonById.has(row.employeeId)) {
        targetLateReasonById.set(row.employeeId, row.lateReason ?? null);
      }
    }

    const excludedDays = new Set(approvedFlags.map((f) => f.date));

    // توسيع فترات الإجازة المعتمدة إلى أيام yyyy-MM-dd لكل موظف
    const leaveDays = new Map<number, Set<string>>();
    for (const leave of approvedLeaves) {
      let days = leaveDays.get(leave.employeeId);
      if (!days) {
        days = new Set();
        leaveDays.set(leave.employeeId, days);
      }
      const cursor = new Date(leave.startDate);
      cursor.setHours(0, 0, 0, 0);
      const lastDay = new Date(leave.endDate);
      lastDay.setHours(0, 0, 0, 0);
      let guard = 0;
      while (cursor <= lastDay && guard < 400) {
        days.add(formatDateKey(cursor));
        cursor.setDate(cursor.getDate() + 1);
        guard++;
      }
    }

    const activeEmployeeIds = activeIdsExcludingLeave(employees.map((e) => e.id), onLeaveToday);
    const nameById = new Map(employees.map((e) => [e.id, e.name]));

    const input: PersonalRhythmInput = {
      arrivals,
      excludedDays,
      leaveDays,
      date,
      activeEmployeeIds,
    };

    const evaluations = evaluatePersonalDay(input);
    const recent = evaluateRecent(input);
    const recentById = new Map(recent.map((r) => [r.employeeId, r]));

    const judged = evaluations.filter(
      (e) => e.status === 'UNUSUAL_LATE' || e.status === 'WITHIN_PATTERN' || e.status === 'NORMAL'
    );

    const notes = evaluations
      .filter((e) => e.status === 'UNUSUAL_LATE')
      .map((e) => {
        const r = recentById.get(e.employeeId);
        return {
          ...e,
          employeeName: nameById.get(e.employeeId) ?? '',
          medianTime: e.medianMinutes !== null ? formatMinutes(e.medianMinutes) : null,
          unusualCountRecent: r?.unusualCount ?? 0,
          repeat: r?.repeat ?? false,
          lateReason: targetLateReasonById.get(e.employeeId) ?? null,
        };
      })
      .sort((a, b) => (b.adjustedMinutes ?? 0) - (a.adjustedMinutes ?? 0));

    const repeat = recent
      .filter((r) => r.repeat)
      .map((r) => ({
        employeeId: r.employeeId,
        employeeName: nameById.get(r.employeeId) ?? '',
        unusualCount: r.unusualCount,
        unusualDates: r.unusualDates,
      }));

    // اليوم الحالي قبل نهاية الدوام (حسب CompanySettings) = أولي provisional
    const now = new Date();
    const workEndMinutes = parseHHMM(settings?.workEndTime, 17 * 60);
    const nowMinutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const provisional = date === formatDateKey(now) && nowMinutes < workEndMinutes;

    return NextResponse.json(
      {
        date,
        provisional,
        exceptionalDay: excludedDays.has(date),
        notes,
        repeat,
        summary: {
          evaluated: judged.length,
          insufficient: evaluations.filter((e) => e.status === 'INSUFFICIENT_HISTORY').length,
          teamShiftUsed: judged.length > 0 && judged.every((e) => e.teamShiftUsed),
          exceptional: evaluations.filter((e) => e.status === 'EXCEPTIONAL_DAY').length,
          noArrival: evaluations.filter((e) => e.status === 'NO_ARRIVAL').length,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('GET /api/nabd/personal error:', error);
    return NextResponse.json({ error: 'خطأ في حساب إيقاع الموظفين' }, { status: 500 });
  }
}
