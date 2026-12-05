import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { format } from "date-fns";

export async function GET(request: NextRequest) {
  try {
    const latestAttendance = await prisma.attendance.findFirst({
      orderBy: { timestamp: 'desc' },
      select: { timestamp: true }
    });

    if (!latestAttendance) {
      return NextResponse.json({ date: null });
    }

    const date = format(new Date(latestAttendance.timestamp), 'yyyy-MM-dd');
    return NextResponse.json({ date });

  } catch (error) {
    console.error('Error fetching latest attendance date:', error);
    return NextResponse.json(
      { error: 'Failed to fetch latest attendance date' },
      { status: 500 }
    );
  }
}
