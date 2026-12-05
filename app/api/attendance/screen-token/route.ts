import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { createScreenToken } from '@/lib/screen-token';

// POST /api/attendance/screen-token — للإدارة فقط
// يولّد رابط شاشة العرض العامة بتوكن عرض فقط صالح 90 يوماً (يُولَّد مرة واحدة).
export async function POST(request: NextRequest) {
  try {
    const authToken = request.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;

    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }
    if (session.role?.toUpperCase() !== 'ADMIN') {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const token = await createScreenToken();
    const url = `/attendance/display?screen=${encodeURIComponent(token)}`;

    return NextResponse.json(
      { success: true, token, url },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Screen token generation error:', error);
    return NextResponse.json(
      { error: 'Failed to generate screen token' },
      { status: 500 }
    );
  }
}
