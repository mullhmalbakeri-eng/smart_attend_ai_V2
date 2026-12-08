import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { computeAttendanceStatus, getAttendanceSettings } from '@/lib/attendance-logic';
import { formatDateKey, parseDateKey } from '@/lib/nabd/exceptional-day';
import { formatArabicDateShort } from '@/lib/format';

/** ساعة:دقيقة (24 ساعة) لرسائل الإشعارات والبطاقات */
function fmtHM(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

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

    // إعادة تحقق من اليوم الناتج كاملاً وقت القرار (قد تكون تغيرت السجلات منذ التقديم)
    const reqIn = correction.inRequestedTime ?? (correction.type === 'IN' ? correction.requestedTime : null);
    const reqOut = correction.outRequestedTime ?? (correction.type === 'OUT' ? correction.requestedTime : null);
    const dayStart0 = parseDateKey(formatDateKey(correction.requestedTime));
    const dayEnd0 = new Date(dayStart0);
    dayEnd0.setDate(dayEnd0.getDate() + 1);
    const currentDayRecords = await prisma.attendance.findMany({
      where: {
        employeeId: correction.employeeId,
        timestamp: { gte: dayStart0, lt: dayEnd0 },
        supersededByCorrectionRequestId: null,
      },
      select: { type: true, timestamp: true },
      orderBy: { timestamp: 'asc' },
    });
    const curIn = currentDayRecords.find((r) => r.type === 'IN')?.timestamp ?? null;
    const curOut = [...currentDayRecords].reverse().find((r) => r.type === 'OUT')?.timestamp ?? null;
    const resultingIn = reqIn ?? curIn;
    const resultingOut = reqOut ?? curOut;
    if (decision === 'APPROVE') {
      if (resultingOut && !resultingIn) {
        return NextResponse.json(
          { error: `لا يوجد دخول يوم ${formatArabicDateShort(correction.requestedTime)} — الخروج المطلوب ${fmtHM(resultingOut)} بلا دخول` },
          { status: 400 }
        );
      }
      if (resultingIn && resultingOut && resultingOut.getTime() < resultingIn.getTime()) {
        return NextResponse.json(
          { error: `الخروج ${fmtHM(resultingOut)} قبل الدخول ${fmtHM(resultingIn)} في اليوم نفسه — راجِع الوقتين` },
          { status: 400 }
        );
      }
    }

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
      // إنشاء سجل لكل نوع مطلوب واستبدال القائم لنفس اليوم والنوع (محفوظ بوسمه)
      const createCorrected = async (type: 'IN' | 'OUT', at: Date) => {
        const status = computeAttendanceStatus(type, at, settings);
        const created = await tx.attendance.create({
          data: {
            employeeId: correction.employeeId,
            date: at,
            timestamp: at,
            type,
            status,
            correctionRequestId: correction.id,
          },
          select: { id: true },
        });
        const existing = await tx.attendance.findMany({
          where: {
            employeeId: correction.employeeId,
            type,
            timestamp: { gte: dayStart0, lt: dayEnd0 },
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
        return created.id;
      };
      const inId = reqIn ? await createCorrected('IN', reqIn) : null;
      const outId = reqOut ? await createCorrected('OUT', reqOut) : null;
      return tx.attendanceCorrectionRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          note: note || null,
          reviewedById: session.id,
          reviewedAt: new Date(),
          decidedAttendanceId: inId ?? outId,
          decidedInAttendanceId: inId,
          decidedOutAttendanceId: outId,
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
    const typeAr = reqIn && reqOut ? 'دخول وخروج' : reqIn ? 'دخول' : 'خروج';
    const noteSuffix = note ? ` — ${note}` : '';
    await prisma.notification.create({
      data: {
        userId: correction.employeeId,
        type: 'ATTENDANCE_CORRECTION_REVIEWED',
        message: `${decisionAr} طلب تصحيح الحضور (${typeAr} يوم ${formatArabicDateShort(correction.requestedTime)}${reqIn ? ` دخول ${fmtHM(reqIn)}` : ''}${reqOut ? ` خروج ${fmtHM(reqOut)}` : ''})${noteSuffix}`,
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
