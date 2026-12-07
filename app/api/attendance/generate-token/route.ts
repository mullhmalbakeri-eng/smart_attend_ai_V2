import { NextRequest, NextResponse } from "next/server";
import { generateQRToken, generateLiveMonitorToken } from "@/lib/qr-engine";
import { prisma } from "@/lib/prisma";
import { verifySession } from "@/lib/auth";
import {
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

    const token = generateLiveMonitorToken();
    return NextResponse.json(
      { success: true, token },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json({ error: 'Failed to generate token' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const { employeeId } = await request.json();

    if (!employeeId) {
      return NextResponse.json(
        { error: 'Employee ID is required' },
        { status: 400 }
      );
    }

    // الإدارة تولّد لمن يشاء — والموظف لحسابه فقط
    const isAdmin = session.role?.toUpperCase() === 'ADMIN';
    if (!isAdmin && Number(employeeId) !== session.id) {
      return NextResponse.json(
        { error: 'يمكنك توليد رمز حضورك فقط' },
        { status: 403 }
      );
    }

    // لا يُولَّد رمز لموظف معطّل
    const target = await prisma.employee.findUnique({
      where: { id: Number(employeeId) },
      select: { id: true, isActive: true },
    });
    if (!target) {
      return NextResponse.json({ error: 'Employee not found' }, { status: 404 });
    }
    if (!target.isActive) {
      return NextResponse.json({ error: 'هذا الحساب معطّل' }, { status: 403 });
    }

    // Invalidate all old tokens for this employee
    await prisma.qrToken.updateMany({
      where: {
        employeeId: Number(employeeId),
        isUsed: false
      },
      data: {
        isUsed: true
      }
    });

    // Generate a new QR token
    const token = await generateQRToken(Number(employeeId));
    
    // Return token with no caching headers
    return NextResponse.json(
      { success: true, token },
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0'
        }
      }
    );
  } catch (error) {
    console.error('Token generation error:', error);
    return NextResponse.json(
      { error: 'Failed to generate token' },
      { status: 500 }
    );
  }
}
