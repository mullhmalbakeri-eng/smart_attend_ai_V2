import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { formatDateKey } from '@/lib/nabd/exceptional-day';
import { isLateReason } from '@/lib/late-reason';

// PATCH /api/attendance/late-reason  { attendanceId, reason }
// الموظف يضبط سبب التأخير لسجله هو فقط: سجل دخول LATE في نفس اليوم، مرة واحدة.
export async function PATCH(request: NextRequest) {
  try {
    const authToken = request.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const attendanceId = Number(body?.attendanceId);
    const reason = body?.reason;
    if (!Number.isInteger(attendanceId) || attendanceId <= 0) {
      return NextResponse.json({ error: 'معرف السجل غير صحيح' }, { status: 400 });
    }
    if (!isLateReason(reason)) {
      return NextResponse.json({ error: 'سبب التأخير غير صحيح' }, { status: 400 });
    }

    const record = await prisma.attendance.findUnique({
      where: { id: attendanceId },
      select: { id: true, employeeId: true, type: true, status: true, timestamp: true, lateReason: true },
    });
    if (!record) {
      return NextResponse.json({ error: 'السجل غير موجود' }, { status: 404 });
    }
    // الملكية: لسجله هو فقط
    if (record.employeeId !== session.id) {
      return NextResponse.json({ error: 'لا يمكنك تعديل سجل موظف آخر' }, { status: 403 });
    }
    if (record.type !== 'IN' || record.status !== 'LATE') {
      return NextResponse.json({ error: 'هذا السجل ليس دخولاً متأخراً' }, { status: 400 });
    }
    if (formatDateKey(record.timestamp) !== formatDateKey(new Date())) {
      return NextResponse.json({ error: 'يمكن ضبط السبب لسجل اليوم نفسه فقط' }, { status: 400 });
    }

    // مرة واحدة — تحديث ذري مشروط بأن السبب ما زال فارغاً
    const updated = await prisma.attendance.updateMany({
      where: { id: record.id, employeeId: record.employeeId, lateReason: null },
      data: { lateReason: reason },
    });
    if (updated.count === 0) {
      return NextResponse.json({ error: 'تم تسجيل سبب لهذا السجل مسبقاً' }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      attendance: { id: record.id, lateReason: reason },
    });
  } catch (error) {
    console.error('PATCH /api/attendance/late-reason error:', error);
    return NextResponse.json({ error: 'خطأ في تحديث سبب التأخير' }, { status: 500 });
  }
}
