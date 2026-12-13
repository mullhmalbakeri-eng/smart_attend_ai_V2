import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifySession } from "@/lib/auth";
import { getAttendanceSettings } from "@/lib/attendance-logic";
import { computeDaySummary } from "@/lib/day-summary";
import { formatDateKey } from "@/lib/nabd/exceptional-day";
import { formatClockTime } from "@/lib/format";

// إحصائيات اللوحة والمراقبة من الدالة اليومية المشتركة نفسها (lib/day-summary):
// حاضرون = من لديهم أول دخول، غياب = النشطون − الحضور − الإجازة المعتمدة،
// ومتأخر رسمي بأول دخول مع استثناء اليوم الاستثنائي المعتمد.
export async function GET(request: NextRequest) {
  try {
    // سبب التأخير للمدير فقط — غيره لا يراه في هذه الاستجابة أبداً
    const sessionToken = request.cookies.get('auth-token')?.value;
    const session = sessionToken ? await verifySession(sessionToken) : null;
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }
    const isAdminSession = session.role?.toUpperCase() === 'ADMIN';
    if (!isAdminSession) {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const settings = await getAttendanceSettings();
    const [summary, activeDepartments, recentCheckIns] = await Promise.all([
      computeDaySummary(today, settings, false),
      prisma.department.count({
        where: { employees: { some: {} } },
      }),
      prisma.attendance.findMany({
        // المستبدل يُستبعد في الخادم قبل take — لا يترك فراغات في آخر السجلات
        where: { timestamp: { gte: today }, supersededByCorrectionRequestId: null },
        orderBy: [{ employee: { name: 'asc' } }, { timestamp: 'asc' }],
        take: 10,
        include: {
          employee: {
            include: { department: true },
          },
        },
      }),
    ]);

    return NextResponse.json({
      date: formatDateKey(today),
      totalEmployees: summary.activeEmployees,
      presentToday: summary.checkIns,
      absentToday: summary.absent,
      lateToday: summary.late,
      lateExempt: summary.lateExempt,
      exceptionalDay: summary.exceptionalDay,
      exemptUntilMinutes: summary.exemptUntilMinutes,
      earlyLeaveToday: summary.earlyLeave,
      outWithoutIn: summary.outWithoutIn,
      attendanceToday: summary.attendanceRatePercent,
      missingCheckout: summary.missingCheckout,
      activeDepartments,
      recentCheckIns: recentCheckIns.map((r) => ({
        id: String(r.id),
        userName: r.employee?.name || 'غير معروف',
        department: r.employee?.department?.name || '',
        time: formatClockTime(r.timestamp),
        timestamp: r.timestamp,
        type: r.type,
        status: r.status,
        isSuperseded: false,
        isCorrection: r.correctionRequestId != null,
        lateReason: isAdminSession ? (r.lateReason ?? null) : null,
      })),
    });
  } catch (error) {
    console.error("Dashboard stats error:", error);
    return NextResponse.json({ error: "Failed to fetch dashboard stats" }, { status: 500 });
  }
}
