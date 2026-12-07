import { NextRequest, NextResponse } from 'next/server';
import {
  findActiveScreenToken,
  getClientIp,
  isScreenIpAllowed,
  rotateScreenToken,
} from '@/lib/screen-token-db';

// POST /api/attendance/screen-token/exchange — استبدال رابط الشاشة مرة واحدة بكوكي
// يقبل التوكن من هيدر x-screen-token أو جسم الطلب {token}.
// عند النجاح: يُدوَّر التوكن في القاعدة (يبطل الرابط القديم فوراً) ويُضبط كوكي
// httpOnly SameSite=Strict بالتوكن الجديد، ثم يحذف العميل المعامل من الشريط.
// الاستعمال الثاني لنفس الرابط يفشل 401 لأن هاشه لم يعد موجوداً.
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
    const presented =
      request.headers.get('x-screen-token') ??
      (typeof body?.token === 'string' ? body.token : null);

    const row = await findActiveScreenToken(presented);
    if (!row) {
      return NextResponse.json(
        { error: 'رابط الشاشة غير صالح أو مستخدم مسبقاً' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const ip = getClientIp(request.headers);
    if (!(await isScreenIpAllowed(ip))) {
      return NextResponse.json(
        { error: 'الشبكة غير مسموحة لتوكن الشاشة' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const rotatedToken = await rotateScreenToken(row.id, ip);
    const maxAgeSeconds = row.expiresAt
      ? Math.max(0, Math.floor((row.expiresAt.getTime() - Date.now()) / 1000))
      : 90 * 24 * 60 * 60;
    // Secure فقط على HTTPS فعلياً (مباشر أو عبر بروكسي موثوق) — على http (رابط خارجي محلي)
    // يرفض المتصفح الكوكي الآمن فينقطع الاستبدال وتبقى الشاشة بلا اعتماد.
    const secure =
      request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https' ||
      request.url.startsWith('https://');

    const response = NextResponse.json(
      { success: true },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    response.cookies.set('screen-token', rotatedToken, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure,
      maxAge: maxAgeSeconds,
    });
    return response;
  } catch (error) {
    console.error('Screen token exchange error:', error);
    return NextResponse.json(
      { error: 'Failed to exchange screen token' },
      { status: 500 }
    );
  }
}
