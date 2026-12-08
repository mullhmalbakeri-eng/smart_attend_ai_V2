import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { isValidDateKey, parseDateKey } from '@/lib/nabd/exceptional-day';
import { formatArabicDateShort, formatClockTime } from '@/lib/format';

async function getSession(request: NextRequest) {
  const authToken = request.cookies.get('auth-token')?.value;
  return authToken ? await verifySession(authToken) : null;
}

const VALID_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

// GET /api/attendance/corrections?status=PENDING|APPROVED|REJECTED
// المدير يرى الكل، والموظف يرى طلباته هو فقط.
export async function GET(request: NextRequest) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }
    const isAdmin = session.role?.toUpperCase() === 'ADMIN';
    const statusParam = request.nextUrl.searchParams.get('status')?.toUpperCase();
    const status =
      statusParam && (VALID_STATUSES as readonly string[]).includes(statusParam)
        ? statusParam
        : undefined;

    const corrections = await prisma.attendanceCorrectionRequest.findMany({
      where: {
        ...(isAdmin ? {} : { employeeId: session.id }),
        ...(status ? { status } : {}),
      },
      include: {
        employee: { select: { id: true, name: true, email: true } },
        reviewer: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    // الوقت المسجل حالياً لنفس اليوم والنوع (يراه المدير قبل قراره)
    const withExistingTime = await Promise.all(
      corrections.map(async (c) => {
        const dayEnd = new Date(c.date);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const existing = await prisma.attendance.findFirst({
          where: {
            employeeId: c.employeeId,
            type: c.type,
            timestamp: { gte: c.date, lt: dayEnd },
            supersededByCorrectionRequestId: null,
          },
          orderBy: { timestamp: 'asc' },
          select: { timestamp: true },
        });
        return { ...c, existingTime: existing?.timestamp ?? null };
      })
    );

    return NextResponse.json(
      { corrections: withExistingTime },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('GET /api/attendance/corrections error:', error);
    return NextResponse.json({ error: 'خطأ في جلب طلبات التصحيح' }, { status: 500 });
  }
}

// POST /api/attendance/corrections  { date, type, time, reason }
// الموظف يطلب تصحيحاً لنفسه فقط: خلال 3 أيام، وقت غير مستقبلي،
// لا خروج قبل دخول اليوم نفسه، وطلب معلّق واحد لكل (يوم × نوع).
export async function POST(request: NextRequest) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const dateValue = body?.date;
    const type = body?.type;
    const timeValue = body?.time;
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';

    if (typeof dateValue !== 'string' || !isValidDateKey(dateValue)) {
      return NextResponse.json({ error: 'تاريخ غير صحيح' }, { status: 400 });
    }
    if (type !== 'IN' && type !== 'OUT') {
      return NextResponse.json({ error: 'نوع التصحيح غير صحيح: يجب أن يكون دخولاً أو خروجاً' }, { status: 400 });
    }
    const timeMatch = typeof timeValue === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeValue) : null;
    if (!timeMatch) {
      return NextResponse.json({ error: 'وقت غير صحيح: يجب أن يكون بصيغة HH:MM' }, { status: 400 });
    }
    if (!reason || reason.length > 500) {
      return NextResponse.json({ error: 'سبب التصحيح مطلوب (حتى 500 حرف)' }, { status: 400 });
    }

    const requestedTime = parseDateKey(dateValue);
    requestedTime.setHours(Number(timeMatch[1]), Number(timeMatch[2]), 0, 0);
    if (requestedTime.getTime() > Date.now()) {
      return NextResponse.json({ error: 'لا يمكن طلب وقت في المستقبل' }, { status: 400 });
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const dayStart = parseDateKey(dateValue);
    const ageDays = Math.round((todayStart.getTime() - dayStart.getTime()) / 86400000);
    if (ageDays < 0 || ageDays > 3) {
      return NextResponse.json({ error: 'يمكن طلب التصحيح خلال 3 أيام من تاريخه فقط' }, { status: 400 });
    }

    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const dayRecords = await prisma.attendance.findMany({
      where: {
        employeeId: session.id,
        timestamp: { gte: dayStart, lt: dayEnd },
      },
      select: { type: true, timestamp: true },
      orderBy: { timestamp: 'asc' },
    });
    if (type === 'OUT') {
      const firstIn = dayRecords.find((r) => r.type === 'IN');
      if (!firstIn || firstIn.timestamp > requestedTime) {
        return NextResponse.json(
          { error: 'لا يمكن طلب خروج قبل الدخول في اليوم نفسه' },
          { status: 400 }
        );
      }
    } else {
      const firstOut = dayRecords.find((r) => r.type === 'OUT');
      if (firstOut && firstOut.timestamp < requestedTime) {
        return NextResponse.json(
          { error: 'يوجد خروج مسجل قبل وقت الدخول المطلوب في اليوم نفسه' },
          { status: 400 }
        );
      }
    }

    const pendingDuplicate = await prisma.attendanceCorrectionRequest.findFirst({
      where: { employeeId: session.id, date: dayStart, type, status: 'PENDING' },
      select: { id: true },
    });
    if (pendingDuplicate) {
      return NextResponse.json(
        { error: 'يوجد طلب معلّق لنفس اليوم والنوع — انتظر قرار المدير' },
        { status: 409 }
      );
    }

    const correction = await prisma.attendanceCorrectionRequest.create({
      data: {
        employeeId: session.id,
        date: dayStart,
        type,
        requestedTime,
        reason,
      },
      include: {
        employee: { select: { id: true, name: true, email: true } },
      },
    });

    // إشعار لكل مدير عند إرسال الطلب (يُعلَّم مقروءاً عند القرار)
    const admins = await prisma.employee.findMany({
      where: { role: 'ADMIN', isActive: true },
      select: { id: true },
    });
    if (admins.length > 0) {
      const typeAr = type === 'IN' ? 'دخول' : 'خروج';
      await prisma.notification.createMany({
        data: admins.map((a) => ({
          userId: a.id,
          type: 'ATTENDANCE_CORRECTION_REQUESTED',
          message: `طلب تصحيح حضور جديد من ${session.name}: ${typeAr} يوم ${formatArabicDateShort(requestedTime)} الساعة ${formatClockTime(requestedTime)} — ${reason}`,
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
