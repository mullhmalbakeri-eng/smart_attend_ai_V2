import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { buildArrivalsFromRows, type PersonalRhythmInput } from '@/lib/nabd/personal-rhythm';
import { evaluateDrift, type DriftInput } from '@/lib/nabd/drift';
import { formatDateKey, isValidDateKey, parseDateKey } from '@/lib/nabd/exceptional-day';
import {
  activeIdsExcludingLeave,
  approvedLeaveIdsOnDate,
  attendanceRowsExcludingLeaveDay,
} from '../leave-filter';

// نبض — الطبقة الثالثة: ملاحظة التغيّر الهادئ (للأدمن فقط — middleware يمنع /api/nabd
// لغير الأدمن، وهذا الفحص دفاع إضافي بنفس أسلوب بقية مسارات nabd).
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

// GET /api/nabd/drift?date=YYYY-MM-DD — للأدمن فقط
// الافتراضي: آخر يوم فيه حضور (بنفس منطق /api/attendance/latest-date).
// استعلام حضور واحد (يغطي نافذتي 10+30 يوم عمل خلفياً) + DayFlag المعتمد +
// الإجازات المعتمدة، ثم الحساب النقي في الذاكرة عبر lib/nabd/drift.
export async function GET(request: NextRequest) {
  try {
    const session = await getAdminSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get('date');

    let date: string | null = dateParam;
    if (date !== null && !isValidDateKey(date)) {
      return NextResponse.json({ error: 'تاريخ غير صحيح' }, { status: 400 });
    }
    if (date === null) {
      const latest = await prisma.attendance.findFirst({
        orderBy: { timestamp: 'desc' },
        select: { timestamp: true },
      });
      date = latest ? formatDateKey(latest.timestamp) : null;
    }
    if (date === null) {
      return NextResponse.json(
        {
          date: null,
          notes: [],
          summary: { evaluated: 0, insufficient: 0, teamDriftUsed: false },
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // نافذة الاستعلام: ٩٥ يوماً تقويمياً خلفياً (نافذتا drift = ٤٠ يوم عمل ≈ ٥٦ يوماً تقويمياً + هامش)
    const endExclusive = parseDateKey(date);
    endExclusive.setDate(endExclusive.getDate() + 1);
    const from = parseDateKey(date);
    from.setDate(from.getDate() - 95);

    const [employees, attendanceRows, approvedFlags, approvedLeaves, approvedCorrections] = await Promise.all([
      prisma.employee.findMany({
        where: { isActive: true },
        orderBy: { id: 'asc' },
        select: { id: true, name: true },
      }),
      prisma.attendance.findMany({
        where: {
          type: 'IN',
          timestamp: { gte: from, lt: endExclusive },
          employee: { isActive: true },
          // السجلات المصححة المعتمدة مستبعدة من خطوط الأساس
          correctionRequestId: null,
        },
        select: { employeeId: true, timestamp: true },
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

    // أول IN فقط لكل موظف في كل يوم
    const arrivals: PersonalRhythmInput['arrivals'] = buildArrivalsFromRows(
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

    const input: DriftInput = {
      arrivals,
      excludedDays,
      leaveDays,
      date,
      activeEmployeeIds,
    };

    const evaluations = evaluateDrift(input);
    const judged = evaluations.filter((e) => e.status === 'DRIFT_LATE' || e.status === 'STABLE');

    const notes = evaluations
      .filter((e) => e.status === 'DRIFT_LATE')
      .map((e) => ({
        ...e,
        employeeName: nameById.get(e.employeeId) ?? '',
        medianPriorTime: e.medianPrior !== null ? formatMinutes(e.medianPrior) : null,
        medianRecentTime: e.medianRecent !== null ? formatMinutes(e.medianRecent) : null,
      }))
      .sort((a, b) => (b.adjShiftMinutes ?? 0) - (a.adjShiftMinutes ?? 0));

    return NextResponse.json(
      {
        date,
        notes,
        summary: {
          evaluated: judged.length,
          insufficient: evaluations.filter((e) => e.status === 'INSUFFICIENT_HISTORY').length,
          teamDriftUsed: judged.length > 0 && judged.every((e) => e.teamDriftUsed),
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('GET /api/nabd/drift error:', error);
    return NextResponse.json({ error: 'خطأ في حساب التغيّر الهادئ' }, { status: 500 });
  }
}
