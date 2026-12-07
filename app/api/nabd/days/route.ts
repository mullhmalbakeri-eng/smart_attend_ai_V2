import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';

async function getAdminSession(request: NextRequest) {
  const authToken = request.cookies.get('auth-token')?.value;
  const session = authToken ? await verifySession(authToken) : null;
  if (!session) return null;
  if (session.role?.toUpperCase() !== 'ADMIN') return null;
  return session;
}

const FLAG_SELECT = {
  date: true,
  scannedCount: true,
  lateCount: true,
  lateRatio: true,
  exemptUntilMinutes: true,
  status: true,
  reviewedById: true,
  reviewedAt: true,
  createdAt: true,
} as const;

// GET /api/nabd/days?status=SUGGESTED|APPROVED|REJECTED  — للأدمن فقط
// يعيد الاقتراح الحالي + آخر 5 أيام معتمدة + القائمة المفلترة
export async function GET(request: NextRequest) {
  try {
    const session = await getAdminSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const validStatuses = ['SUGGESTED', 'APPROVED', 'REJECTED'];
    const filter = status && validStatuses.includes(status.toUpperCase())
      ? status.toUpperCase()
      : undefined;

    const [suggestion, recentApproved, days] = await Promise.all([
      prisma.dayFlag.findFirst({
        where: { status: 'SUGGESTED' },
        orderBy: { date: 'desc' },
        select: FLAG_SELECT,
      }),
      prisma.dayFlag.findMany({
        where: { status: 'APPROVED' },
        orderBy: { date: 'desc' },
        take: 5,
        select: FLAG_SELECT,
      }),
      prisma.dayFlag.findMany({
        ...(filter ? { where: { status: filter } } : {}),
        orderBy: { date: 'desc' },
        take: 100,
        select: FLAG_SELECT,
      }),
    ]);

    return NextResponse.json(
      { suggestion, recentApproved, days },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('GET /api/nabd/days error:', error);
    return NextResponse.json({ error: 'خطأ في جلب الأيام الاستثنائية' }, { status: 500 });
  }
}
