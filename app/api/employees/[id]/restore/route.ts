import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// إعادة تفعيل موظف معطّل
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: idStr } = await params;
    const id = parseInt(idStr);

    if (isNaN(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 });
    }

    const employee = await prisma.employee.update({
      where: { id },
      // إعادة التفعيل لا تُحيي الجلسات الأقدم — تبقى مبطلة
      data: { isActive: true, tokenVersion: { increment: 1 } },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        departmentId: true,
        isActive: true,
        department: { select: { id: true, name: true } },
      },
    });

    return NextResponse.json({ success: true, employee });

  } catch (error) {
    console.error('Error restoring employee:', error);
    return NextResponse.json(
      { error: 'Failed to restore employee' },
      { status: 500 }
    );
  }
}
