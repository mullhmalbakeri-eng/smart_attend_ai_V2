import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';

async function getSession(request: NextRequest) {
  const authToken = request.cookies.get('auth-token')?.value;
  if (!authToken) return null;
  return verifySession(authToken);
}

// GET /api/notifications
export async function GET(request: NextRequest) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const employee = await prisma.employee.findUnique({ where: { email: session.email } });
    if (!employee) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }
    if (!employee.isActive) {
      return NextResponse.json({ error: 'هذا الحساب معطّل' }, { status: 403 });
    }

    // كل مستخدم (حتى الأدمن) يرى إشعاراته هو فقط حسب معرّف المستلم — بلا استثناء للأدمن.
    // إشعارات المدراء العامة تُنشأ أصلاً بصف لكل مدير (userId مختلف)، فكل مدير يرى نسخته هو.
    const rows = await prisma.notification.findMany({
      where: { userId: employee.id },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });

    // دمج أي تكرار موروث لنفس الحدث عند نفس المستلم (نفس النوع+الرسالة): يبقى الأحدث ظاهراً مرة واحدة
    const seen = new Set<string>();
    const notifications = rows.filter((row) => {
      const key = `${row.type}|${row.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 20);
    const unreadCount = notifications.filter((n) => !n.read).length;

    return NextResponse.json(
      { notifications, unreadCount },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('GET /api/notifications error:', error);
    return NextResponse.json({ error: 'خطأ في جلب الإشعارات' }, { status: 500 });
  }
}

// PATCH /api/notifications  — body: { id?: number, markAll?: boolean }
export async function PATCH(request: NextRequest) {
  try {
    const session = await getSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const employee = await prisma.employee.findUnique({ where: { email: session.email } });
    if (!employee) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }
    if (!employee.isActive) {
      return NextResponse.json({ error: 'هذا الحساب معطّل' }, { status: 403 });
    }

    const { id, markAll } = await request.json();
    // تعليم المقروء مقيد دائماً بصاحب الإشعارات نفسه — حتى الأدمن لا يمس إشعارات غيره
    const scope = { userId: employee.id };

    if (markAll) {
      await prisma.notification.updateMany({
        where: { ...scope, read: false },
        data: { read: true },
      });
    } else if (id) {
      await prisma.notification.updateMany({
        where: { id, ...scope },
        data: { read: true },
      });
    }

    return NextResponse.json(
      { success: true },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('PATCH /api/notifications error:', error);
    return NextResponse.json({ error: 'خطأ في تحديث الإشعارات' }, { status: 500 });
  }
}
