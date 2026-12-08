import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { passwordPolicyError } from '@/lib/password';

export async function POST(request: NextRequest) {
  try {
    const authToken = request.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = body?.newPassword;

    if (!currentPassword) {
      return NextResponse.json({ error: 'كلمة المرور الحالية مطلوبة' }, { status: 400 });
    }

    const newPasswordError = passwordPolicyError(newPassword);
    if (newPasswordError) {
      return NextResponse.json({ error: newPasswordError }, { status: 400 });
    }

    const employee = await prisma.employee.findUnique({
      where: { id: session.id },
      select: { id: true, password: true },
    });
    if (!employee) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }

    const currentMatches = await bcrypt.compare(currentPassword, employee.password);
    if (!currentMatches) {
      return NextResponse.json({ error: 'كلمة المرور الحالية غير صحيحة' }, { status: 401 });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await prisma.employee.update({
      where: { id: employee.id },
      data: {
        password: hashedPassword,
        // تغيير كلمة المرور يُبطل كل الجلسات الأقدم فوراً
        tokenVersion: { increment: 1 },
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    return NextResponse.json({ success: true, message: 'تم تغيير كلمة المرور. يرجى تسجيل الدخول مجدداً' });
  } catch (error) {
    console.error('POST /api/auth/change-password error:', error);
    return NextResponse.json({ error: 'تعذّر تغيير كلمة المرور' }, { status: 500 });
  }
}
