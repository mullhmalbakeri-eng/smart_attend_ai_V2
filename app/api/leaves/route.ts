import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { countWorkdaysInclusive, parseLocalDateInput } from '@/lib/leave-days';

const VALID_TYPES = ['ANNUAL', 'SICK', 'EMERGENCY', 'UNPAID'];

async function getSession(request: NextRequest) {
  const authToken = request.cookies.get('auth-token')?.value;
  if (!authToken) return null;
  return verifySession(authToken);
}

// مجموع أيام العمل لطلبات ANNUAL المعلّقة (PENDING) — تُخصم من الرصيد عند الطلب
async function getPendingAnnualDays(employeeId: number): Promise<number> {
  const pending = await prisma.leaveRequest.findMany({
    where: { employeeId, type: 'ANNUAL', status: 'PENDING' },
    select: { startDate: true, endDate: true },
  });
  return pending.reduce((sum, leave) => sum + countWorkdaysInclusive(leave.startDate, leave.endDate), 0);
}

// GET /api/leaves
export async function GET(request: NextRequest) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const employee = await prisma.employee.findUnique({
      where: { email: session.email },
    });
    if (!employee) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }
    if (!employee.isActive) {
      return NextResponse.json({ error: 'هذا الحساب معطّل' }, { status: 403 });
    }

    const statusFilter = request.nextUrl.searchParams.get('status');

    const where =
      employee.role === 'ADMIN'
        ? statusFilter ? { status: statusFilter } : {}
        : { employeeId: employee.id, ...(statusFilter ? { status: statusFilter } : {}) };

    const leaves = await prisma.leaveRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        employee: { select: { id: true, name: true, email: true } },
        reviewedBy: { select: { id: true, name: true } },
      },
    });

    const pendingAnnualDays = await getPendingAnnualDays(employee.id);
    const availableAnnualLeave = Math.max(0, employee.annualLeaveBalance - pendingAnnualDays);

    return NextResponse.json(
      {
        leaves,
        annualLeaveBalance: employee.annualLeaveBalance,
        pendingAnnualDays,
        availableAnnualLeave,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('GET /api/leaves error:', error);
    return NextResponse.json({ error: 'خطأ في جلب طلبات الإجازة' }, { status: 500 });
  }
}

// POST /api/leaves
export async function POST(request: NextRequest) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const employee = await prisma.employee.findUnique({
      where: { email: session.email },
    });
    if (!employee) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }
    if (!employee.isActive) {
      return NextResponse.json({ error: 'هذا الحساب معطّل' }, { status: 403 });
    }

    const { type, startDate, endDate, reason } = await request.json();

    if (!VALID_TYPES.includes(type)) {
      return NextResponse.json({ error: 'نوع الإجازة غير صحيح' }, { status: 400 });
    }

    // تواريخ YYYY-MM-DD تُبنى محلياً بلا انزياح UTC
    const start = parseLocalDateInput(startDate);
    const end = parseLocalDateInput(endDate);

    if (!start || !end) {
      return NextResponse.json({ error: 'تاريخ غير صحيح' }, { status: 400 });
    }
    if (start > end) {
      return NextResponse.json({ error: 'تاريخ البداية يجب أن يكون قبل تاريخ النهاية' }, { status: 400 });
    }

    // الإجازة السنوية تُحسب وتُخصم بأيام العمل فقط (الأحد–الخميس)، وتُرفض بلا أي يوم عمل
    const requestedWorkdays = countWorkdaysInclusive(start, end);
    if (type === 'ANNUAL' && requestedWorkdays === 0) {
      return NextResponse.json(
        { error: 'الفترة لا تتضمن أيام عمل (الجمعة والسبت عطلة)' },
        { status: 400 }
      );
    }

    const overlapping = await prisma.leaveRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: end },
        endDate: { gte: start },
      },
    });
    if (overlapping) {
      return NextResponse.json({ error: 'يوجد طلب إجازة آخر متداخل مع هذه الفترة' }, { status: 409 });
    }

    if (type === 'ANNUAL') {
      const pendingAnnualDays = await getPendingAnnualDays(employee.id);
      const available = Math.max(0, employee.annualLeaveBalance - pendingAnnualDays);
      if (requestedWorkdays > available) {
        return NextResponse.json(
          {
            error: `رصيد الإجازات السنوية غير كافٍ (المتاح: ${available} يوم، المطلوب: ${requestedWorkdays} يوم${
              pendingAnnualDays > 0 ? `، محجوز مسبقاً لطلبات معلّقة: ${pendingAnnualDays} يوم` : ''
            })`,
          },
          { status: 400 }
        );
      }
    }

    const leave = await prisma.leaveRequest.create({
      data: {
        employeeId: employee.id,
        type,
        startDate: start,
        endDate: end,
        reason: reason || null,
        status: 'PENDING',
      },
    });

    const admins = await prisma.employee.findMany({
      where: { role: 'ADMIN' },
      select: { id: true },
    });

    if (admins.length > 0) {
      await prisma.notification.createMany({
        data: admins.map((admin) => ({
          userId: admin.id,
          type: 'LEAVE_REQUESTED',
          message: `${employee.name} قدّم طلب إجازة جديد`,
          link: '/dashboard/leaves',
        })),
      });
    }

    return NextResponse.json(
      { leave },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('POST /api/leaves error:', error);
    return NextResponse.json({ error: 'خطأ في تقديم طلب الإجازة' }, { status: 500 });
  }
}
