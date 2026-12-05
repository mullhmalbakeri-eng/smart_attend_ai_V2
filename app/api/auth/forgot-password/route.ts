import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function POST(request: Request) {
  try {
    const { email } = await request.json();

    if (typeof email !== 'string' || !email.trim()) {
      return NextResponse.json(
        { message: 'البريد الإلكتروني مطلوب' },
        { status: 400 }
      );
    }

    const normalizedEmail = email.toLowerCase().trim();

    const employee = await prisma.employee.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, name: true, email: true },
    });

    if (employee) {
      // TODO: Implement actual email sending logic here (generate reset token, store it with expiry, send email)
      console.log('Password reset would be sent to:', employee.email);
    } else {
      console.log('Password reset requested for unknown email:', normalizedEmail);
    }

    // نفس الرسالة دايماً — بدون كشف وجود البريد من عدمه
    return NextResponse.json({
      message: 'إذا كان البريد الإلكتروني مسجلاً، ستصلك رسالة قريباً',
    });

  } catch (error) {
    console.error('Forgot Password API Error:', error);
    return NextResponse.json(
      { message: 'حدث خطأ في الخادم. يرجى المحاولة مرة أخرى' },
      { status: 500 }
    );
  }
}
