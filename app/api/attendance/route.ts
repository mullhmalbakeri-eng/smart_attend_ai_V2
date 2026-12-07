import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { format } from "date-fns";
import { arEG } from "date-fns/locale";
import { getAttendanceSettings, computeAttendanceStatus, type AttendanceSettings } from "@/lib/attendance-logic";
import { verifySession } from "@/lib/auth";
import { formatDateKey, isWeekend } from "@/lib/nabd/exceptional-day";
import { formatArabicDateShort, formatClockTime } from "@/lib/format";

function parseHHMMToMinutes(value: string | null | undefined, fallback: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? '');
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h > 23 || m > 59 ? fallback : h * 60 + m;
}

export interface DayAttendanceSummary {
  date: string;
  checkIns: number;
  onTime: number;
  late: number;
  lateExempt: number;
  out: number;
  earlyLeave: number;
  absent: number;
  onLeave: number;
  activeEmployees: number;
  exceptionalDay: boolean;
  lateRatio: number;
  lateThresholdMinutes: number;
  workEndMinutes: number;
  arrivalBuckets: Array<{ startMinutes: number; count: number; exemptCount: number; lateCount: number }>;
}

/**
 * ملخص يوم لكل موظف: صف الحضور من أول دخول IN فقط لكل موظف نشط،
 * وصف الخروج من آخر خروج، والغياب = النشطون − من لديهم دخول − من في إجازة معتمدة.
 */
async function computeDaySummary(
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

  const [activeEmployees, ins, outs, flag, leaves] = await Promise.all([
    prisma.employee.findMany({
      where: { isActive: true, ...(scopeEmployeeIds ? { id: { in: scopeEmployeeIds } } : {}) },
      select: { id: true },
    }),
    prisma.attendance.findMany({
      where: { timestamp: { gte: start, lt: end }, type: 'IN' },
      select: { employeeId: true, timestamp: true },
      orderBy: { timestamp: 'asc' },
    }),
    prisma.attendance.findMany({
      where: { timestamp: { gte: start, lt: end }, type: 'OUT' },
      select: { employeeId: true, timestamp: true },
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

  const firstIn = new Map<number, Date>();
  for (const row of ins) {
    if (!activeIds.has(row.employeeId)) continue;
    if (!firstIn.has(row.employeeId)) firstIn.set(row.employeeId, row.timestamp);
  }
  const lastOut = new Map<number, Date>();
  for (const row of outs) {
    if (!activeIds.has(row.employeeId)) continue;
    lastOut.set(row.employeeId, row.timestamp);
  }

  let onTime = 0;
  let late = 0;
  let lateExempt = 0;
  const bucketMap = new Map<number, { count: number; exemptCount: number; lateCount: number }>();
  for (const ts of firstIn.values()) {
    const status = computeAttendanceStatus('IN', ts, settings);
    const exempt = exceptionalDay && status === 'LATE';
    if (status === 'ON_TIME') onTime++;
    else if (status === 'LATE' && exempt) lateExempt++;
    else if (status === 'LATE') late++;
    if (includeBuckets) {
      const minutes = ts.getHours() * 60 + ts.getMinutes() + ts.getSeconds() / 60;
      const bucketStart = Math.floor(minutes / 10) * 10;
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

  const onLeaveIds = new Set(
    leaves.map((l) => l.employeeId).filter((id) => activeIds.has(id))
  );
  const checkIns = firstIn.size;
  const lateTotal = late + lateExempt;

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
    absent: Math.max(0, activeIds.size - checkIns - onLeaveIds.size),
    onLeave: onLeaveIds.size,
    activeEmployees: activeIds.size,
    exceptionalDay,
    lateRatio: checkIns > 0 ? lateTotal / checkIns : 0,
    lateThresholdMinutes:
      parseHHMMToMinutes(settings.workStartTime, 9 * 60) + settings.gracePeriodMinutes,
    workEndMinutes: parseHHMMToMinutes(settings.workEndTime, 17 * 60),
    arrivalBuckets,
  };
}

/** آخر يوم عمل (بلا جمعة/سبت) قبل التاريخ المعطى حصراً */
function previousWorkday(day: Date): Date {
  const cursor = new Date(day);
  cursor.setHours(0, 0, 0, 0);
  do {
    cursor.setDate(cursor.getDate() - 1);
  } while (isWeekend(formatDateKey(cursor)));
  return cursor;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date');
    const employeeId = searchParams.get('employeeId');

    const targetDate = date ? new Date(date) : new Date();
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

    const records = attendances.map(record => {
      // الحالة تُحسب بالمنطق الموحد (CompanySettings) وليس من الحالة المخزّنة
      const status = computeAttendanceStatus(record.type, record.timestamp, settings);
      const exempt = lateExemptDay && status === 'LATE';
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
        exempt,
        date: format(new Date(record.timestamp), 'yyyy-MM-dd', { locale: arEG }),
        time: formatClockTime(record.timestamp),
        formattedDate: formatArabicDateShort(record.timestamp),
        statusBadge: {
          text: exempt
            ? 'تأخير مُعفى: يوم استثنائي'
            : status === 'ON_TIME' ? 'في الوقت' : status === 'LATE' ? 'متأخر' : status === 'EARLY_LEAVE' ? 'مغادرة مبكرة' : 'خروج',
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
      total: records.length,
      totalEmployees,
      previousDate: previousSummary.date,
      previous: previousSummary,
    };

    return NextResponse.json({
      records,
      summary,
      dayFlag: dayFlag
        ? { date: dayFlag.date, status: dayFlag.status, lateRatio: dayFlag.lateRatio }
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
