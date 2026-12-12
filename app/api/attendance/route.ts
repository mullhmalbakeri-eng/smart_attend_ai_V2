import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { format } from "date-fns";
import { arEG } from "date-fns/locale";
import { getAttendanceSettings, computeAttendanceStatus } from "@/lib/attendance-logic";
import { computeDaySummary, isLateExempt, parseHHMMToMinutes, previousWorkday } from "@/lib/day-summary";
import { verifySession } from "@/lib/auth";
import { formatDateKey, isValidDateKey, isWeekend, parseDateKey } from "@/lib/nabd/exceptional-day";
import { formatArabicDateShort, formatClockTime, formatDurationMinutes } from "@/lib/format";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date');
    const employeeId = searchParams.get('employeeId');

    // مفتاح YYYY-MM-DD يُبنى محلياً (لا UTC) حتى لا ينزاح اليوم باختلاف منطقة الخادم
    const targetDate = date && isValidDateKey(date) ? parseDateKey(date) : new Date();
    targetDate.setHours(0, 0, 0, 0);
    const nextDay = new Date(targetDate);
    nextDay.setDate(nextDay.getDate() + 1);

    // الملكية: غير المدير يرى سجلاته هو فقط (معامل employeeId يُتجاهل له عمداً)
    const session = request.cookies.get('auth-token')?.value
      ? await verifySession(request.cookies.get('auth-token')!.value)
      : null;
    const isAdminSession = session?.role?.toUpperCase() === 'ADMIN';
    const ownScopeIds = !isAdminSession && session ? [session.id] : undefined;

    const whereClause: Prisma.AttendanceWhereInput = {
      timestamp: { gte: targetDate, lt: nextDay }
    };

    if (ownScopeIds) {
      whereClause.employeeId = ownScopeIds[0];
    } else if (employeeId) {
      whereClause.employeeId = parseInt(employeeId);
    }

    const [attendances, totalEmployees] = await Promise.all([
      prisma.attendance.findMany({
        where: whereClause,
        include: {
          employee: {
            select: {
              id: true, name: true, email: true,
              department: { select: { id: true, name: true } }
            }
          }
        },
        orderBy: { timestamp: 'desc' }
      }),
      prisma.employee.count()
    ]);

    const settings = await getAttendanceSettings();

    // نبض: يوم استثنائي معتمد — التأخير مُعفى من العدّ (دون تعديل سجلات الحضور الأصلية)
    const dateKey = formatDateKey(targetDate);
    const dayFlag = await prisma.dayFlag.findUnique({ where: { date: dateKey } });
    const lateExemptDay = dayFlag?.status === 'APPROVED';

    // شارات خاصة: حضور أثناء إجازة معتمدة/في عطلة لا يُحسب تأخيراً، وخروج بلا دخول
    const weekendDay = isWeekend(dateKey);
    const approvedLeaves = await prisma.leaveRequest.findMany({
      where: { status: 'APPROVED', startDate: { lt: nextDay }, endDate: { gte: targetDate } },
      select: { employeeId: true },
    });
    const onLeaveIds = new Set(approvedLeaves.map((l) => l.employeeId));
    const inTodayIds = new Set(
      attendances.filter((r) => r.type === 'IN').map((r) => r.employeeId)
    );

    const records = attendances.map(record => {
      // الحالة تُحسب بالمنطق الموحد (CompanySettings) وليس من الحالة المخزّنة
      const status = computeAttendanceStatus(record.type, record.timestamp, settings);
      const exemptCap = dayFlag?.exemptUntilMinutes ?? null;
      const arrivalMinutes =
        record.timestamp.getHours() * 60 + record.timestamp.getMinutes() + record.timestamp.getSeconds() / 60;
      const exempt = isLateExempt({
        status,
        arrivalMinutes,
        exceptionalDay: lateExemptDay,
        exemptUntilMinutes: exemptCap,
      });
      const onLeave = onLeaveIds.has(record.employeeId);
      const outWithoutIn = record.type === 'OUT' && !inTodayIds.has(record.employeeId);
      const specialBadge =
        record.type === 'IN' && status === 'LATE' && (onLeave || weekendDay)
          ? onLeave
            ? 'حضور أثناء إجازة'
            : 'حضور في عطلة'
          : outWithoutIn
            ? 'خروج بلا دخول'
            : null;
      // تسمية العرض للخروج (القيم المخزنة لا تتغير): لا "في الوقت" للخروج أبداً
      const workEndMinutes = parseHHMMToMinutes(settings.workEndTime, 17 * 60);
      const outLabel =
        record.type === 'OUT'
          ? status === 'EARLY_LEAVE'
            ? 'خروج مبكر'
            : arrivalMinutes > workEndMinutes
              ? `انصراف بعد الدوام بـ ${formatDurationMinutes(arrivalMinutes - workEndMinutes)}`
              : 'انصراف'
          : null;
      const statusText =
        specialBadge ??
        (exempt
          ? 'تأخير مُعفى: يوم استثنائي'
          : (outLabel ??
            (status === 'ON_TIME' ? 'في الوقت' : status === 'LATE' ? 'متأخر' : 'خروج')));
      return {
        id: record.id,
        employeeId: record.employeeId,
        user: {
          id: record.employee.id,
          name: record.employee.name,
          email: record.employee.email,
          department: record.employee.department
        },
        timestamp: record.timestamp,
        type: record.type,
        status,
        lateReason: record.lateReason ?? null,
        outWithoutIn,
        isCorrection: record.correctionRequestId != null,
        correctionRequestId: record.correctionRequestId ?? null,
        isSuperseded: record.supersededByCorrectionRequestId != null,
        exempt,
        date: format(new Date(record.timestamp), 'yyyy-MM-dd', { locale: arEG }),
        time: formatClockTime(record.timestamp),
        formattedDate: formatArabicDateShort(record.timestamp),
        statusBadge: {
          text: statusText,
          color: 'green', bgColor: '', textColor: '', borderColor: ''
        }
      };
    });

    // ملخص لكل موظف من أول دخول IN فقط (لا عدّ مزدوج للخروج في "في الوقت")
    const currentSummary = await computeDaySummary(targetDate, settings, true, ownScopeIds);
    const prevDate = previousWorkday(targetDate);
    const previousSummary = await computeDaySummary(prevDate, settings, false, ownScopeIds);

    const summary = {
      ...currentSummary,
      // السجلات المستبدلة بتصحيح معتمد لا تُحسب في أي عدّاد — total القابلة للعرض غير المستبدلة فقط
      total: records.filter((record) => !record.isSuperseded).length,
      totalEmployees,
      previousDate: previousSummary.date,
      previous: previousSummary,
    };

    return NextResponse.json({
      records,
      summary,
      dayFlag: dayFlag
        ? {
            date: dayFlag.date,
            status: dayFlag.status,
            lateRatio: dayFlag.lateRatio,
            exemptUntilMinutes: dayFlag.exemptUntilMinutes ?? null,
          }
        : null
    });

  } catch (error) {
    console.error('Error fetching attendance:', error);
    return NextResponse.json(
      { error: 'Failed to fetch attendance records' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    // إنشاء يدوي للحضور: للمدير فقط — الموظف يسجّل حضوره عبر /api/attendance/scan بهويته من الجلسة
    const authToken = request.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }
    if (session.role?.toUpperCase() !== 'ADMIN') {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const body = await request.json();
    const { employeeId, type } = body;

    if (!employeeId || !type) {
      return NextResponse.json(
        { error: 'Employee ID and type are required' },
        { status: 400 }
      );
    }

    // لا يُكتب حضور لموظف غير موجود أو معطّل
    const target = await prisma.employee.findUnique({
      where: { id: parseInt(employeeId) },
      select: { id: true, isActive: true },
    });
    if (!target) {
      return NextResponse.json({ error: 'Employee not found' }, { status: 404 });
    }
    if (!target.isActive) {
      return NextResponse.json({ error: 'هذا الحساب معطّل' }, { status: 403 });
    }

    // الوقت والحالة من الخادم دائماً — تُتجاهل أي قيم مرسلة من العميل
    const now = new Date();
    const computedStatus = computeAttendanceStatus(type as 'IN' | 'OUT', now, await getAttendanceSettings());
    const attendance = await prisma.attendance.create({
      data: {
        employeeId: parseInt(employeeId),
        type: type as 'IN' | 'OUT',
        status: computedStatus,
        date: now
      },
      include: {
        employee: {
          select: {
            id: true, name: true, email: true,
            department: { select: { id: true, name: true } }
          }
        }
      }
    });

    return NextResponse.json({
      ...attendance,
      user: {
        id: attendance.employee.id,
        name: attendance.employee.name,
        email: attendance.employee.email,
        department: attendance.employee.department
      }
    }, { status: 201 });

  } catch (error) {
    console.error('Error creating attendance:', error);
    return NextResponse.json(
      { error: 'Failed to create attendance record' },
      { status: 500 }
    );
  }
}
