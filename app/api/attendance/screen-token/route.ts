import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createScreenTokenRecord } from '@/lib/screen-token-db';

// توكنات شاشة العرض العامة — للإدارة فقط (فحص جلسة داخل الراوتر؛ middleware يمرر الجلسة فقط هنا).
// التوكن نفسه لا يُخزَّن في القاعدة أبداً — يُخزَّن هاش SHA-256 فقط (انظر lib/screen-token-db).
async function getAdminSession(request: NextRequest) {
  const authToken = request.cookies.get('auth-token')?.value;
  const session = authToken ? await verifySession(authToken) : null;
  if (!session) return null;
  if (session.role?.toUpperCase() !== 'ADMIN') return null;
  return session;
}

const PUBLIC_TOKEN_SELECT = {
  id: true,
  label: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
  lastUsedAt: true,
  lastIp: true,
} as const;

// GET — قائمة التوكنات (بلا الهاش ولا التوكنات نفسها)
export async function GET(request: NextRequest) {
  try {
    const session = await getAdminSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }
    const tokens = await prisma.screenToken.findMany({
      orderBy: { createdAt: 'desc' },
      select: PUBLIC_TOKEN_SELECT,
    });
    return NextResponse.json({ tokens }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Screen token list error:', error);
    return NextResponse.json({ error: 'Failed to list screen tokens' }, { status: 500 });
  }
}

// POST — إنشاء توكن جديد (رابط تفعيل يُستعمل مرة واحدة ثم يُستبدل بكوكي)
export async function POST(request: NextRequest) {
  try {
    const session = await getAdminSession(request);
    if (!session) {
      const authToken = request.cookies.get('auth-token')?.value;
      if (!authToken) {
        return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
      }
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as { label?: unknown } | null;
    const label =
      typeof body?.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 60) : null;

    const { id, token } = await createScreenTokenRecord(label);
    const url = `/attendance/display?screen=${encodeURIComponent(token)}`;

    return NextResponse.json(
      { success: true, id, token, url },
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
