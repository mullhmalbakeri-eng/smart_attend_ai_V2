import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAttendanceSettings, computeAttendanceStatus } from "@/lib/attendance-logic";
import { formatDateKey } from "@/lib/nabd/exceptional-day";

export async function GET() {
  try {
    // Get today's date at midnight
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const settings = await getAttendanceSettings();

    const [totalEmployees, todayIns, todayOuts, recentCheckIns] = await Promise.all([
      prisma.employee.count(),
      prisma.attendance.findMany({
        where: { timestamp: { gte: today }, type: "IN" },
        select: { employeeId: true, timestamp: true },
      }),
      prisma.attendance.findMany({
        where: { timestamp: { gte: today }, type: "OUT" },
        select: { employeeId: true, timestamp: true },
      }),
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

    const presentIds = new Set(todayIns.map((record) => record.employeeId));
    const presentToday = presentIds.size;
    const absentToday = Math.max(0, totalEmployees - presentToday);

    // LATE و EARLY_LEAVE يحسبان بنفس منطق scan (CompanySettings) وليس 9:00 ثابتة
    const lateIds = new Set(
      todayIns
        .filter((record) => computeAttendanceStatus("IN", record.timestamp, settings) === "LATE")
        .map((record) => record.employeeId)
    );

    // نبض: يوم استثنائي معتمد — التأخير مُعفى من العدّ (دون تعديل سجلات الحضور)
    const todayKey = formatDateKey(today);
    const dayFlag = await prisma.dayFlag.findUnique({ where: { date: todayKey } });
    const lateExemptDay = dayFlag?.status === "APPROVED";
    const lateExempt = lateExemptDay ? lateIds.size : 0;
    const lateToday = lateExemptDay ? 0 : lateIds.size;

    const earlyLeaveIds = new Set(
      todayOuts
        .filter((record) => computeAttendanceStatus("OUT", record.timestamp, settings) === "EARLY_LEAVE")
        .map((record) => record.employeeId)
    );
    const earlyLeaveToday = earlyLeaveIds.size;

    const stats = {
      totalEmployees,
      presentToday,
      absentToday,
      lateToday,
      lateExempt,
      exceptionalDay: lateExemptDay,
      earlyLeaveToday,
      recentCheckIns: recentCheckIns.map((record) => ({
        id: record.id,
        userName: record.employee.name,
        department: record.employee.department?.name || "Unknown",
        time: record.timestamp.toLocaleTimeString("ar-EG", {
          hour: "2-digit",
          minute: "2-digit",
        }),
        type: record.type,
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
