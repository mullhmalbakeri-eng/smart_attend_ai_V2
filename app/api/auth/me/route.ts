import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET(request: NextRequest) {
  const token = request.cookies.get('auth-token')?.value;
  const session = token ? await verifySession(token) : null;

  if (!session) {
    return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
  }

  // تحقق مباشر من قاعدة البيانات حتى لا يبقى الحساب المعطّل داخلاً
  // بينما جلسته ما زالت صالحة (24 ساعة)
  const employee = await prisma.employee.findUnique({
    where: { id: session.id },
    select: { id: true, name: true, email: true, role: true, isActive: true },
  });

  if (!employee || !employee.isActive) {
    return NextResponse.json({ error: 'هذا الحساب معطّل' }, { status: 401 });
  }

  return NextResponse.json({
    user: {
      id: employee.id,
      name: employee.name,
      email: employee.email,
      role: employee.role,
    },
  });
}
