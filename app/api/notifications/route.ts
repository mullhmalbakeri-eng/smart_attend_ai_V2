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

    const isAdmin = employee.role === 'ADMIN';
    const rows = await prisma.notification.findMany({
      where: isAdmin ? {} : { userId: employee.id },
      orderBy: { createdAt: 'desc' },
      // للأدمن نجلب أكثر ثم ندمج المتطابقات (نفس الحدث وُزع نسخة لكل أدمن)
      take: isAdmin ? 60 : 20,
    });

    let notifications = rows;
    let unreadCount: number;
    if (isAdmin) {
      // كل أدمن يرى إشعاراته وإشعارات الأدمن العامة مرة واحدة:
      // ندمج الصفوف المتطابقة (نفس النوع+الرسالة) عبر المستلمين، مع تفضيل نسخته هو عند وجودها.
      const groups = new Map<
        string,
        { rep: (typeof rows)[number]; ownUnread: boolean | null; anyUnread: boolean }
      >();
      for (const row of rows) {
        const key = `${row.type}|${row.message}`;
        const group = groups.get(key);
        if (!group) {
          groups.set(key, {
            rep: row,
            ownUnread: row.userId === employee.id ? !row.read : null,
            anyUnread: !row.read,
          });
        } else {
          group.anyUnread = group.anyUnread || !row.read;
          if (row.userId === employee.id) {
            group.rep = row;
            group.ownUnread = !row.read;
          }
        }
      }
      const deduped = [...groups.values()].slice(0, 20);
      notifications = deduped.map((g) => g.rep);
      unreadCount = deduped.filter((g) => (g.ownUnread ?? g.anyUnread) === true).length;
    } else {
      unreadCount = await prisma.notification.count({
        where: { userId: employee.id, read: false },
      });
    }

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
    const scope = employee.role === 'ADMIN' ? {} : { userId: employee.id };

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
