import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { formatDateKey, isValidDateKey, parseDateKey } from '@/lib/nabd/exceptional-day';
import {
  buildArrivalsFromRows,
  evaluatePersonalDay,
} from '@/lib/nabd/personal-rhythm';
import { computeDaySummary } from '@/lib/day-summary';
import { getAttendanceSettings } from '@/lib/attendance-logic';
import { formatArabicDateShort } from '@/lib/format';
import {
  evaluateCorrectionEligibility,
  isCorrectionReasonCategory,
  resolveCorrectionListScope,
} from '@/lib/correction-eligibility';
import {
  buildCorrectionEligibilityInput,
  correctionRejectStatus,
} from '@/lib/correction-policy';

async function getSession(request: NextRequest) {
  const authToken = request.cookies.get('auth-token')?.value;
  return authToken ? await verifySession(authToken) : null;
}

const VALID_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

/** ساعة:دقيقة (24 ساعة) لرسائل الإشعارات والبطاقات */
function fmtHM(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function normalizeTimes(c: {
  type: string;
  requestedTime: Date;
  inRequestedTime: Date | null;
  outRequestedTime: Date | null;
}): { inTime: Date | null; outTime: Date | null } {
  return {
    inTime: c.inRequestedTime ?? (c.type === 'IN' ? c.requestedTime : null),
    outTime: c.outRequestedTime ?? (c.type === 'OUT' ? c.requestedTime : null),
  };
}

// GET /api/attendance/corrections?status=...&scope=review
// الافتراضي شخصي لكل دور (طلبات المستخدم نفسه فقط — بما فيه المدير)؛
// والشامل للمدير فقط عند scope=review صراحة (قائمة المراجعة في التقارير). للمدير تُضاف بيانات بطاقة القرار:
// فرق المطلوب عن الأصلي، وسيط وصول الموظف المعتاد، عدد طلباته آخر 30 يوماً،
// ونسبة تأخر الفريق ذلك اليوم — كلها محسوبة بدوال lib/nabd كما هي.
export async function GET(request: NextRequest) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }
    const isAdmin = session.role?.toUpperCase() === 'ADMIN';
    const effectiveScope = resolveCorrectionListScope(
      isAdmin,
      request.nextUrl.searchParams.get('scope')
    );
    const statusParam = request.nextUrl.searchParams.get('status')?.toUpperCase();
    const status =
      statusParam && (VALID_STATUSES as readonly string[]).includes(statusParam)
        ? statusParam
        : undefined;

    const corrections = await prisma.attendanceCorrectionRequest.findMany({
      where: {
        ...(effectiveScope === 'REVIEW' ? {} : { employeeId: session.id }),
        ...(status ? { status } : {}),
      },
      include: {
        employee: { select: { id: true, name: true, email: true } },
        reviewer: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    // الوقت المسجل حالياً (أول دخول/آخر خروج غير مستبدَل) + الأوقات المطلوبة واللقطة الأصلية
    const withTimes = await Promise.all(
      corrections.map(async (c) => {
        const dayEnd = new Date(c.date);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const dayRecords = await prisma.attendance.findMany({
          where: {
            employeeId: c.employeeId,
            timestamp: { gte: c.date, lt: dayEnd },
            supersededByCorrectionRequestId: null,
          },
          select: { type: true, timestamp: true },
          orderBy: { timestamp: 'asc' },
        });
        const liveIn = dayRecords.find((r) => r.type === 'IN')?.timestamp ?? null;
        const liveOut = [...dayRecords].reverse().find((r) => r.type === 'OUT')?.timestamp ?? null;
        const { inTime, outTime } = normalizeTimes(c);
        const originalInTime = c.originalInTime ?? liveIn;
        const originalOutTime = c.originalOutTime ?? liveOut;
        return {
          ...c,
          inTime,
          outTime,
          originalInTime,
          originalOutTime,
          existingInTime: liveIn,
          existingOutTime: liveOut,
          resultingInTime: inTime ?? liveIn,
          resultingOutTime: outTime ?? liveOut,
          diffInMinutes:
            inTime && originalInTime ? Math.round((inTime.getTime() - originalInTime.getTime()) / 60000) : null,
          diffOutMinutes:
            outTime && originalOutTime ? Math.round((outTime.getTime() - originalOutTime.getTime()) / 60000) : null,
          medianMinutes: null as number | null,
          requestsLast30: 0,
          teamLateRatio: null as number | null,
        };
      })
    );

    if (effectiveScope === 'REVIEW' && withTimes.length > 0) {
      const settings = await getAttendanceSettings();
      const employeeIds = [...new Set(withTimes.map((c) => c.employeeId))];
      const since30 = new Date(Date.now() - 30 * 86400000);
      const counts = await prisma.attendanceCorrectionRequest.groupBy({
        by: ['employeeId'],
        where: { employeeId: { in: employeeIds }, createdAt: { gte: since30 } },
        _count: { _all: true },
      });
      const countByEmployee = new Map(counts.map((r) => [r.employeeId, r._count._all]));

      const dates = [...new Set(withTimes.map((c) => formatDateKey(c.date)))];
      const medianByDate = new Map<string, Map<number, number | null>>();
      const teamRatioByDate = new Map<string, number>();
      for (const dateKey of dates) {
        const summary = await computeDaySummary(parseDateKey(dateKey), settings, false);
        teamRatioByDate.set(dateKey, summary.lateRatio);

        const endExclusive = parseDateKey(dateKey);
        endExclusive.setDate(endExclusive.getDate() + 1);
        const from = parseDateKey(dateKey);
        from.setDate(from.getDate() - 95);
        const [rows, approvedCorrections] = await Promise.all([
          prisma.attendance.findMany({
            where: {
              type: 'IN',
              timestamp: { gte: from, lt: endExclusive },
              employee: { isActive: true },
              correctionRequestId: null,
            },
            select: { employeeId: true, timestamp: true },
            orderBy: { timestamp: 'asc' },
          }),
          prisma.attendanceCorrectionRequest.findMany({
            where: { status: 'APPROVED', type: 'IN', date: { gte: from, lt: endExclusive } },
            select: { employeeId: true, date: true },
          }),
        ]);
        const correctedKeys = new Set(
          approvedCorrections.map((r) => `${r.employeeId}|${formatDateKey(r.date)}`)
        );
        const baselineRows = rows.filter(
          (r) => !correctedKeys.has(`${r.employeeId}|${formatDateKey(r.timestamp)}`)
        );
        const arrivals = buildArrivalsFromRows(
          baselineRows.map((r) => ({
            employeeId: r.employeeId,
            dateKey: formatDateKey(r.timestamp),
            type: 'IN',
            minutes: r.timestamp.getHours() * 60 + r.timestamp.getMinutes() + r.timestamp.getSeconds() / 60,
          }))
        );
        const evals = evaluatePersonalDay({
          arrivals,
          excludedDays: new Set<string>(),
          leaveDays: new Map<number, Set<string>>(),
          date: dateKey,
          activeEmployeeIds: employeeIds,
        });
        medianByDate.set(
          dateKey,
          new Map(evals.map((e) => [e.employeeId, e.baselineN >= 10 ? e.medianMinutes : null]))
        );
      }

      for (const c of withTimes) {
        const dateKey = formatDateKey(c.date);
        c.medianMinutes = medianByDate.get(dateKey)?.get(c.employeeId) ?? null;
        c.teamLateRatio = teamRatioByDate.get(dateKey) ?? null;
        c.requestsLast30 = countByEmployee.get(c.employeeId) ?? 0;
      }
    }

    return NextResponse.json(
      { corrections: withTimes },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('GET /api/attendance/corrections error:', error);
    return NextResponse.json({ error: 'خطأ في جلب طلبات التصحيح' }, { status: 500 });
  }
}

// POST /api/attendance/corrections  { date, inTime?, outTime?, reason }
// طلب واحد لكل يوم (دخول و/أو خروج): يُتحقق من اليوم الناتج كاملاً
// (المطلوب فوق الموجود غير المستبدَل) قبل الإنشاء، وتُحفظ الأوقات الأصلية لقطةً.
export async function POST(request: NextRequest) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const dateValue = body?.date;
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';

    if (typeof dateValue !== 'string' || !isValidDateKey(dateValue)) {
      return NextResponse.json({ error: 'تاريخ غير صحيح' }, { status: 400 });
    }
    if (!isCorrectionReasonCategory(body?.reasonCategory)) {
      return NextResponse.json({ error: 'اختر سبب التصحيح من القائمة' }, { status: 400 });
    }
    if (reason.length < 10 || reason.length > 500) {
      return NextResponse.json(
        { error: 'اشرح سبب التصحيح في 10 أحرف على الأقل (حتى 500 حرف)' },
        { status: 400 }
      );
    }

    const dayStart = parseDateKey(dateValue);
    const parseTimeField = (value: unknown): Date | null | 'invalid' => {
      if (value === undefined || value === null || value === '') return null;
      const match = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
      if (!match) return 'invalid';
      const d = new Date(dayStart);
      d.setHours(Number(match[1]), Number(match[2]), 0, 0);
      return d;
    };
    // توافق خلفي: صيغة {type, time} القديمة تتحول لأحد الوقتين
    let inRaw = body?.inTime;
    let outRaw = body?.outTime;
    if (inRaw === undefined && outRaw === undefined && body?.time) {
      if (body.type === 'IN') inRaw = body.time;
      else if (body.type === 'OUT') outRaw = body.time;
    }
    const inTime = parseTimeField(inRaw);
    const outTime = parseTimeField(outRaw);
    if (inTime === 'invalid' || outTime === 'invalid') {
      return NextResponse.json({ error: 'وقت غير صحيح: يجب أن يكون بصيغة HH:MM' }, { status: 400 });
    }
    if (!inTime && !outTime) {
      return NextResponse.json({ error: 'أدخل وقت الدخول أو وقت الخروج المطلوب تصحيحه على الأقل' }, { status: 400 });
    }

    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const dayRecords = await prisma.attendance.findMany({
      where: {
        employeeId: session.id,
        timestamp: { gte: dayStart, lt: dayEnd },
        supersededByCorrectionRequestId: null,
      },
      select: { type: true, timestamp: true },
      orderBy: { timestamp: 'asc' },
    });
    const existingIn = dayRecords.find((r) => r.type === 'IN')?.timestamp ?? null;
    const existingOut = [...dayRecords].reverse().find((r) => r.type === 'OUT')?.timestamp ?? null;

    // الأهلية الموحدة (نفس الدالة عند الاعتماد): مهلة، مشكلة باليوم، تكرار، حد شهري، نوافذ، ترتيب
    const policySettings = await getAttendanceSettings();
    const eligibilityInput = await buildCorrectionEligibilityInput(session.id, dateValue, policySettings, {
      inRequested: inTime,
      outRequested: outTime,
    });
    const eligibility = evaluateCorrectionEligibility(eligibilityInput);
    if (!eligibility.eligible) {
      return NextResponse.json(
        { error: eligibility.message, reason: eligibility.reason },
        { status: correctionRejectStatus(eligibility.reason) }
      );
    }

    let correction;
    try {
      correction = await prisma.attendanceCorrectionRequest.create({
        data: {
          employeeId: session.id,
          date: dayStart,
          type: inTime && outTime ? 'BOTH' : inTime ? 'IN' : 'OUT',
          requestedTime: inTime ?? outTime!,
          inRequestedTime: inTime,
          outRequestedTime: outTime,
          originalInTime: existingIn,
          originalOutTime: existingOut,
          reason,
          reasonCategory: body.reasonCategory,
        },
        include: {
          employee: { select: { id: true, name: true, email: true } },
        },
      });
    } catch (error) {
      // الفهرس الجزئي الفريد للمعلقة يلتقط أي سباق متزامن
      if ((error as { code?: string })?.code === 'P2002') {
        return NextResponse.json(
          { error: 'يوجد طلب تصحيح معلّق لهذا اليوم — انتظر قرار المدير', reason: 'ALREADY_HAS_REQUEST' },
          { status: 409 }
        );
      }
      throw error;
    }

    // إشعار لكل مدير عند إرسال الطلب (يُعلَّم مقروءاً عند القرار)
    const admins = await prisma.employee.findMany({
      where: { role: 'ADMIN', isActive: true },
      select: { id: true },
    });
    if (admins.length > 0) {
      const parts: string[] = [];
      if (inTime) parts.push(`دخول ${fmtHM(inTime)}`);
      if (outTime) parts.push(`خروج ${fmtHM(outTime)}`);
      await prisma.notification.createMany({
        data: admins.map((a) => ({
          userId: a.id,
          type: 'ATTENDANCE_CORRECTION_REQUESTED',
          message: `طلب تصحيح حضور جديد من ${session.name}: ${parts.join(' و')} يوم ${formatArabicDateShort(dayStart)} — ${reason}`,
          link: '/dashboard/reports',
          correctionRequestId: correction.id,
        })),
      });
    }

    return NextResponse.json({ success: true, correction }, { status: 201 });
  } catch (error) {
    console.error('POST /api/attendance/corrections error:', error);
    return NextResponse.json({ error: 'خطأ في إنشاء طلب التصحيح' }, { status: 500 });
  }
}
