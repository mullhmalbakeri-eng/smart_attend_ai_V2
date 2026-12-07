import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

function clearAuthCookie(response: NextResponse): NextResponse {
  response.cookies.set('auth-token', '', {
    httpOnly: true,
    path: '/',
    sameSite: 'none',
    secure: true,
    maxAge: 0,
  });
  return response;
}

function unauthorized(message: string): NextResponse {
  return clearAuthCookie(NextResponse.json({ error: message }, { status: 401 }));
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get('auth-token')?.value;
  const session = token ? await verifySession(token) : null;

  // توكن مفقود أو غير صالح: امسح الكوكي ثم 401
  if (!session) {
    return unauthorized('غير مصرح');
  }

  const employee = await prisma.employee.findUnique({
    where: { id: session.id },
    select: { id: true, name: true, email: true, role: true, isActive: true },
  });

  // مستخدم غير موجود أو معطّل: امسح الكوكي ثم 401
  if (!employee || !employee.isActive) {
    return unauthorized('الحساب غير موجود أو معطّل');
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
