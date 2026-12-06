import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

// POST /api/attendance/screen-token/[id] — إلغاء توكن شاشة (للأدمن فقط)
// يضبط revokedAt؛ أي استعمال لاحق للتوكن (هيدر أو كوكي) يُرفض 401 من تحقق القاعدة.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authToken = request.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }
    if (session.role?.toUpperCase() !== 'ADMIN') {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const { id } = await params;
    const tokenId = Number(id);
    if (!Number.isInteger(tokenId) || tokenId <= 0) {
      return NextResponse.json({ error: 'معرف توكن غير صحيح' }, { status: 400 });
    }

    const existing = await prisma.screenToken.findUnique({
      where: { id: tokenId },
      select: { id: true, revokedAt: true },
    });
    if (!existing) {
      return NextResponse.json({ error: 'التوكن غير موجود' }, { status: 404 });
    }

    const updated = await prisma.screenToken.update({
      where: { id: tokenId },
      data: { revokedAt: existing.revokedAt ?? new Date() },
      select: {
        id: true,
        label: true,
        createdAt: true,
        expiresAt: true,
        revokedAt: true,
        lastUsedAt: true,
        lastIp: true,
      },
    });

    return NextResponse.json(
      { success: true, token: updated },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Screen token revoke error:', error);
    return NextResponse.json({ error: 'Failed to revoke screen token' }, { status: 500 });
  }
}
