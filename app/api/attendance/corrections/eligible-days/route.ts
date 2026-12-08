import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { getAttendanceSettings } from '@/lib/attendance-logic';
import { formatDateKey } from '@/lib/nabd/exceptional-day';
import { evaluateCorrectionEligibility } from '@/lib/correction-eligibility';
import { buildCorrectionEligibilityInput } from '@/lib/correction-policy';

// GET /api/attendance/corrections/eligible-days
// الأيام المؤهلة للتصحيح ضمن المهلة (نفس دالة الأهلية) + المتبقي من الحد الشهري.
export async function GET(request: NextRequest) {
  try {
    const authToken = request.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const settings = await getAttendanceSettings();
    const limit = settings.correctionMonthlyLimit ?? 3;
    const deadlineDays = settings.correctionDeadlineDays ?? 3;

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const monthStart = new Date(todayStart.getFullYear(), todayStart.getMonth(), 1);
    const nextMonth = new Date(monthStart);
    nextMonth.setMonth(nextMonth.getMonth() + 1);
    const monthlyUsed = await prisma.attendanceCorrectionRequest.count({
      where: {
        employeeId: session.id,
        date: { gte: monthStart, lt: nextMonth },
      },
    });

    const days: Array<{
      date: string;
      problem: 'MISSING_IN' | 'MISSING_OUT' | 'LATE';
      firstInTime: Date | null;
      lastOutTime: Date | null;
    }> = [];
    for (let offset = deadlineDays; offset >= 0; offset--) {
      const day = new Date(todayStart);
      day.setDate(day.getDate() - offset);
      const dateKey = formatDateKey(day);
      const input = await buildCorrectionEligibilityInput(session.id, dateKey, settings, {
        inRequested: null,
        outRequested: null,
      });
      const eligibility = evaluateCorrectionEligibility(input);
      if (!eligibility.eligible) continue;
      const problem = !input.firstIn
        ? 'MISSING_IN'
        : !input.lastOut
          ? 'MISSING_OUT'
          : 'LATE';
      days.push({
        date: dateKey,
        problem,
        firstInTime: input.firstIn,
        lastOutTime: input.lastOut,
      });
    }

    return NextResponse.json(
      {
        days,
        monthlyLimit: limit,
        monthlyUsed,
        monthlyRemaining: Math.max(0, limit - monthlyUsed),
        deadlineDays,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('GET /api/attendance/corrections/eligible-days error:', error);
    return NextResponse.json({ error: 'خطأ في جلب الأيام المؤهلة' }, { status: 500 });
  }
}
