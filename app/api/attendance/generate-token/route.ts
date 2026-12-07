import { NextRequest, NextResponse } from "next/server";
import { generateLiveMonitorToken } from "@/lib/qr-engine";
import { prisma } from "@/lib/prisma";
import { verifySession } from "@/lib/auth";
import {
  createScreenTokenRecord,
  findActiveScreenToken,
  getClientIp,
  isScreenIpAllowed,
  touchScreenToken,
} from "@/lib/screen-token-db";

// حد معدل توليد QR بتوكن الشاشة: طلب واحد كل 5 ثوانٍ على الأكثر لكل توكن (في الذاكرة لكل عملية خادم)
const SCREEN_TOKEN_QR_MIN_INTERVAL_MS = 5000;
const lastScreenQrAtByTokenId = new Map<number, number>();

async function getSession(request: NextRequest) {
  const token = request.cookies.get('auth-token')?.value;
  return token ? verifySession(token) : null;
}

// GET endpoint for live monitor screen — للإدارة أو بتوكن شاشة العرض (عرض فقط)
export async function GET(request: NextRequest) {
  try {
    // شاشة العرض العامة: توكن قاعدة بيانات نشط (هيدر أو كوكي) بدل جلسة أدمن.
    // التحقق القاعدي يرفض الملغى/المنتهي، وحد المعدل طلب/5 ثوانٍ لكل توكن،
    // ويُسجَّل آخر IP مستخدم على الصف.
    const presentedScreenToken =
      request.headers.get('x-screen-token') ?? request.cookies.get('screen-token')?.value;
    const screenRow = presentedScreenToken
      ? await findActiveScreenToken(presentedScreenToken)
      : null;
    if (screenRow) {
      const ip = getClientIp(request.headers);
      if (!(await isScreenIpAllowed(ip))) {
        return NextResponse.json(
          { error: 'الشبكة غير مسموحة لتوكن الشاشة' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      const nowMs = Date.now();
      const lastAt = lastScreenQrAtByTokenId.get(screenRow.id);
      if (lastAt !== undefined && nowMs - lastAt < SCREEN_TOKEN_QR_MIN_INTERVAL_MS) {
        return NextResponse.json(
          { error: 'تجاوز حد المعدل: طلب واحد كل 5 ثوانٍ على الأكثر' },
          {
            status: 429,
            headers: {
              'Cache-Control': 'no-store',
              'Retry-After': String(Math.ceil((SCREEN_TOKEN_QR_MIN_INTERVAL_MS - (nowMs - lastAt)) / 1000)),
            },
          }
        );
      }
      lastScreenQrAtByTokenId.set(screenRow.id, nowMs);
      await touchScreenToken(screenRow.id, ip);
      const token = generateLiveMonitorToken(screenRow.id);
      return NextResponse.json(
        { success: true, token },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }
    if (session.role?.toUpperCase() !== 'ADMIN') {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    // إصدار المدير من لوحة المراقبة مربوط أيضاً بصف توكن شاشة نشط في القاعدة (sid)
    // حتى يبقى المسح مقبولاً برمز الشاشة فقط — يُعاد استخدام أول صف نشط أو يُنشأ مخصص للمراقبة
    let monitorRow = await prisma.screenToken.findFirst({
      where: { revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (!monitorRow) {
      const created = await createScreenTokenRecord('لوحة المراقبة (أدمن)');
      monitorRow = { id: created.id };
    }
    const token = generateLiveMonitorToken(monitorRow.id);
    return NextResponse.json(
      { success: true, token },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json({ error: 'Failed to generate token' }, { status: 500 });
  }
}

