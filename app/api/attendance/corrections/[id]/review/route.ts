import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { computeAttendanceStatus, getAttendanceSettings } from '@/lib/attendance-logic';
import { formatDateKey, parseDateKey } from '@/lib/nabd/exceptional-day';
import { formatArabicDateShort, formatClockTime } from '@/lib/format';

// POST /api/attendance/corrections/[id]/review  { decision: "APPROVE"|"REJECT", note? }
// للمدير فقط، ولا يوافق أحد على طلبه هو. عند الاعتماد يُنشأ سجل جديد موسوم
// بالطلب وحالته محسوبة من وقت السجل المصحح نفسه — لا يُعدَّل أي سجل موجود.
// إشعار يُرسل للطرفين (الطالب والمراجع).
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authToken = request.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }
    if (session.role?.toUpperCase() !== 'ADMIN') {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const { id: idStr } = await params;
    const id = Number(idStr);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'معرف الطلب غير صحيح' }, { status: 400 });
    }

    const body = await request.json().catch(() => null);
    const decision = body?.decision;
    const note = typeof body?.note === 'string' ? body.note.trim() : '';
    if (decision !== 'APPROVE' && decision !== 'REJECT') {
      return NextResponse.json({ error: 'قرار غير صحيح: يجب أن يكون اعتماداً أو رفضاً' }, { status: 400 });
    }
    if (decision === 'REJECT' && !note) {
      return NextResponse.json({ error: 'ملاحظة الرفض مطلوبة' }, { status: 400 });
    }
    if (note.length > 500) {
      return NextResponse.json({ error: 'الملاحظة طويلة جداً (حتى 500 حرف)' }, { status: 400 });
    }

    const correction = await prisma.attendanceCorrectionRequest.findUnique({
      where: { id },
      include: { employee: { select: { id: true, name: true } } },
    });
    if (!correction) {
      return NextResponse.json({ error: 'طلب التصحيح غير موجود' }, { status: 404 });
    }
    if (correction.employeeId === session.id) {
      return NextResponse.json({ error: 'لا يمكنك مراجعة طلبك أنت' }, { status: 403 });
    }
    if (correction.status !== 'PENDING') {
      return NextResponse.json({ error: 'تمت مراجعة هذا الطلب مسبقاً' }, { status: 409 });
    }

    const settings = await getAttendanceSettings();
    const decided = await prisma.$transaction(async (tx) => {
      if (decision === 'REJECT') {
        return tx.attendanceCorrectionRequest.update({
          where: { id },
          data: {
            status: 'REJECTED',
            note: note || null,
            reviewedById: session.id,
            reviewedAt: new Date(),
          },
          include: {
            employee: { select: { id: true, name: true, email: true } },
            reviewer: { select: { id: true, name: true } },
          },
        });
      }
      const status = computeAttendanceStatus(correction.type, correction.requestedTime, settings);
      const created = await tx.attendance.create({
        data: {
          employeeId: correction.employeeId,
          date: correction.requestedTime,
          timestamp: correction.requestedTime,
          type: correction.type,
          status,
          correctionRequestId: correction.id,
        },
        select: { id: true },
      });
      // الوقت المصحح وحده يُعتمد في العدادات: كل سجل قائم لنفس اليوم والنوع
      // يُوسم "استُبدل بتصحيح" ويبقى محفوظاً كما هو
      const dayStart = parseDateKey(formatDateKey(correction.requestedTime));
      const dayEnd = new Date(dayStart);
      dayEnd.setDate(dayEnd.getDate() + 1);
      const existing = await tx.attendance.findMany({
        where: {
          employeeId: correction.employeeId,
          type: correction.type,
          timestamp: { gte: dayStart, lt: dayEnd },
          supersededByCorrectionRequestId: null,
          id: { not: created.id },
        },
        select: { id: true },
      });
      if (existing.length > 0) {
        await tx.attendance.updateMany({
          where: { id: { in: existing.map((e) => e.id) } },
          data: { supersededByCorrectionRequestId: correction.id },
        });
      }
      return tx.attendanceCorrectionRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          note: note || null,
          reviewedById: session.id,
          reviewedAt: new Date(),
          decidedAttendanceId: created.id,
        },
        include: {
          employee: { select: { id: true, name: true, email: true } },
          reviewer: { select: { id: true, name: true } },
        },
      });
    });

    // إشعارات الطلب لدى المدراء تُعلَّم مقروءة عند القرار، وإشعار النتيجة للموظف فقط
    await prisma.notification.updateMany({
      where: { correctionRequestId: correction.id, type: 'ATTENDANCE_CORRECTION_REQUESTED' },
      data: { read: true },
    });
    const decisionAr = decision === 'APPROVE' ? 'تم اعتماد' : 'تم رفض';
    const typeAr = correction.type === 'IN' ? 'دخول' : 'خروج';
    const noteSuffix = note ? ` — ${note}` : '';
    await prisma.notification.create({
      data: {
        userId: correction.employeeId,
        type: 'ATTENDANCE_CORRECTION_REVIEWED',
        message: `${decisionAr} طلب تصحيح الحضور (${typeAr} يوم ${formatArabicDateShort(correction.requestedTime)} الساعة ${formatClockTime(correction.requestedTime)})${noteSuffix}`,
        link: '/dashboard/scan',
        correctionRequestId: correction.id,
      },
    });

    return NextResponse.json({ success: true, correction: decided });
  } catch (error) {
    console.error('POST /api/attendance/corrections/[id]/review error:', error);
    return NextResponse.json({ error: 'خطأ في مراجعة طلب التصحيح' }, { status: 500 });
  }
}
