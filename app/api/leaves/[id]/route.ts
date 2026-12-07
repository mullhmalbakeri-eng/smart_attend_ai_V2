import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { countWorkdaysInclusive } from '@/lib/leave-days';

async function getSession(request: NextRequest) {
  const authToken = request.cookies.get('auth-token')?.value;
  if (!authToken) return null;
  return verifySession(authToken);
}

// PATCH /api/leaves/[id]  — للأدمن فقط — body: { status: 'APPROVED'|'REJECTED', reviewNote?: string }
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const reviewer = await prisma.employee.findUnique({ where: { email: session.email } });
    if (!reviewer) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }
    if (!reviewer.isActive) {
      return NextResponse.json({ error: 'هذا الحساب معطّل' }, { status: 403 });
    }
    if (reviewer.role !== 'ADMIN') {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const { id } = await params;
    const leaveId = parseInt(id, 10);
    if (isNaN(leaveId)) {
      return NextResponse.json({ error: 'معرّف غير صحيح' }, { status: 400 });
    }

    const { status, reviewNote } = await request.json();
    if (!['APPROVED', 'REJECTED'].includes(status)) {
      return NextResponse.json({ error: 'حالة غير صحيحة' }, { status: 400 });
    }

    const leave = await prisma.leaveRequest.findUnique({ where: { id: leaveId }, include: { employee: true } });
    if (!leave) {
      return NextResponse.json({ error: 'طلب الإجازة غير موجود' }, { status: 404 });
    }
    if (leave.status !== 'PENDING') {
      return NextResponse.json({ error: 'تمت مراجعة هذا الطلب مسبقاً' }, { status: 409 });
    }

    // الخصم بأيام العمل فقط (الأحد–الخميس) — لا يُعاد حساب إجازات معتمدة سلفاً
    const requestedDays = countWorkdaysInclusive(leave.startDate, leave.endDate);

    const updated = await prisma.$transaction(async (tx) => {
      const updatedLeave = await tx.leaveRequest.update({
        where: { id: leaveId },
        data: { status, reviewedById: reviewer.id, reviewNote: reviewNote || null },
      });

      if (status === 'APPROVED' && leave.type === 'ANNUAL') {
        await tx.employee.update({
          where: { id: leave.employeeId },
          data: { annualLeaveBalance: { decrement: requestedDays } },
        });
      }

      return updatedLeave;
    });

    await prisma.notification.create({
      data: {
        userId: leave.employeeId,
        type: status === 'APPROVED' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
        message: status === 'APPROVED'
          ? 'تمت الموافقة على طلب إجازتك'
          : `تم رفض طلب إجازتك${reviewNote ? `: ${reviewNote}` : ''}`,
        link: '/dashboard/leaves',
      },
    });

    return NextResponse.json({ leave: updated });
  } catch (error) {
    console.error('PATCH /api/leaves/[id] error:', error);
    return NextResponse.json({ error: 'خطأ في تحديث طلب الإجازة' }, { status: 500 });
  }
}
