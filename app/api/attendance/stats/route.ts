import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifySession } from "@/lib/auth";
import { getAttendanceSettings } from "@/lib/attendance-logic";
import { computeDaySummary } from "@/lib/day-summary";
import { formatClockTime } from "@/lib/format";

// نفس الدالة اليومية المشتركة (lib/day-summary) المستخدمة في اللوحة والتقارير والمراقبة.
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
    const [summary, recentCheckIns] = await Promise.all([
      computeDaySummary(today, settings, false),
      prisma.attendance.findMany({
        where: { timestamp: { gte: today } },
        include: {
          employee: {
            include: { department: true },
          },
        },
        orderBy: { timestamp: "desc" },
        take: 10,
      }),
    ]);

    const stats = {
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
      onLeaveToday: summary.onLeave,
      recentCheckIns: recentCheckIns.map((record) => ({
        id: record.id,
        userName: record.employee.name,
        department: record.employee.department?.name || "Unknown",
        time: formatClockTime(record.timestamp),
        type: record.type,
        lateReason: isAdminSession ? (record.lateReason ?? null) : null,
      })),
    };

    return NextResponse.json(stats);
  } catch (error) {
    console.error("Attendance stats error:", error);
    return NextResponse.json(
      { error: "Failed to fetch attendance stats" },
      { status: 500 }
    );
  }
}
