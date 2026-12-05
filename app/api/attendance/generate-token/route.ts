import { NextRequest, NextResponse } from "next/server";
import { generateQRToken, generateLiveMonitorToken } from "@/lib/qr-engine";
import { prisma } from "@/lib/prisma";
import { verifySession } from "@/lib/auth";
import { verifyScreenToken } from "@/lib/screen-token";

async function getSession(request: NextRequest) {
  const token = request.cookies.get('auth-token')?.value;
  return token ? verifySession(token) : null;
}

// GET endpoint for live monitor screen — للإدارة أو بتوكن شاشة العرض (عرض فقط)
export async function GET(request: NextRequest) {
  try {
    // شاشة العرض العامة: توكن مخصص طويل الأجل بدل جلسة أدمن تنتهي كل 24 ساعة
    const screenToken = request.headers.get('x-screen-token');
    if (await verifyScreenToken(screenToken)) {
      const token = generateLiveMonitorToken();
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
  } catch (error) {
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
