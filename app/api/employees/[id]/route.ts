import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { passwordPolicyError } from "@/lib/password";
import bcrypt from "bcryptjs";

// تعطيل موظف (soft delete) — بلا حذف بيانات الحضور
export async function DELETE(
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
      // التعطيل يُبطل الجلسات فوراً (ولا تُحيا بإعادة التفعيل)
      data: { isActive: false, tokenVersion: { increment: 1 } },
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
    console.error('Error disabling employee:', error);
    return NextResponse.json(
      { error: 'Failed to delete employee' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: idStr } = await params;
    const id = parseInt(idStr);

    if (isNaN(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 });
    }

    const body = await request.json();
    const { name, role, departmentId, password } = body;

    // سياسة كلمة المرور الموحدة خادمياً — إذا قُدمت كلمة جديدة فيجب أن تمرّ.
    // السلسلة الفارغة في التعديل تعني «الإبقاء على كلمة المرور الحالية».
    if (password !== undefined && password !== '') {
      const passwordError = passwordPolicyError(password);
      if (passwordError) {
        return NextResponse.json({ error: passwordError }, { status: 400 });
      }
    }

    const existing = await prisma.employee.findUnique({
      where: { id },
      select: { role: true },
    });
    // تغيير كلمة المرور أو الدور يُبطل كل الجلسات الأقدم للموظف فوراً
    const invalidatesSessions =
      Boolean(password) || (role !== undefined && existing?.role !== role);

    const updateData: Prisma.EmployeeUncheckedUpdateInput = {
      name,
      role,
      departmentId: parseInt(departmentId)
    };
    if (password) {
      updateData.password = await bcrypt.hash(password, 10);
      updateData.failedLoginAttempts = 0;
      updateData.lockedUntil = null;
    }
    if (invalidatesSessions) updateData.tokenVersion = { increment: 1 };

    const employee = await prisma.employee.update({
      where: { id },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        departmentId: true,
        isActive: true,
        annualLeaveBalance: true,
        createdAt: true,
        department: { select: { id: true, name: true } },
      }
    });

    return NextResponse.json(employee);

  } catch (error) {
    console.error('Error updating employee:', error);
    return NextResponse.json(
      { error: 'Failed to update employee' },
      { status: 500 }
    );
  }
}
