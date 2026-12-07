import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { formatArabicDay, isValidDateKey } from '@/lib/nabd/exceptional-day';
import { getAttendanceSettings } from '@/lib/attendance-logic';
import { parseHHMMToMinutes } from '@/lib/day-summary';

function formatHHMM(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

async function getAdminSession(request: NextRequest) {
  const authToken = request.cookies.get('auth-token')?.value;
  const session = authToken ? await verifySession(authToken) : null;
  if (!session) return null;
  if (session.role?.toUpperCase() !== 'ADMIN') return null;
  return session;
}

// POST /api/nabd/days/[date]  body: { action: "approve" | "reject" }  — للأدمن فقط
// النظام لا يقرّر شيئاً تلقائياً: الاعتماد/الرفض قرار بشري فقط.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ date: string }> }
) {
  try {
    const session = await getAdminSession(request);
    if (!session) {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const reviewer = await prisma.employee.findUnique({
      where: { email: session.email },
      select: { id: true, isActive: true },
    });
    if (!reviewer || !reviewer.isActive) {
      return NextResponse.json({ error: 'المستخدم غير موجود' }, { status: 404 });
    }

    const { date } = await params;
    if (!isValidDateKey(date)) {
      return NextResponse.json({ error: 'تاريخ غير صحيح' }, { status: 400 });
    }

    const body = await request.json().catch(() => null);
    const action = body?.action;
    if (action !== 'approve' && action !== 'reject') {
      return NextResponse.json({ error: 'إجراء غير مدعوم' }, { status: 400 });
    }

    // سقف الإعفاء (اختياري عند الاعتماد): عدد صحيح بالدقائق لا يسبق نهاية فترة السماح.
    // غياب الحقل يُبقي السقف المخزّن مع الاقتراح؛ وحضوره صراحة بـ null يمسحه
    // (null = السلوك القديم: كل المتأخرين معفين).
    let exemptUntilMinutes: number | null | undefined;
    if (
      action === 'approve' &&
      body &&
      Object.prototype.hasOwnProperty.call(body, 'exemptUntilMinutes')
    ) {
      const cap = body.exemptUntilMinutes;
      if (cap === null) {
        exemptUntilMinutes = null;
      } else {
        if (!Number.isInteger(cap) || cap < 0 || cap > 24 * 60) {
          return NextResponse.json({ error: 'سقف الإعفاء غير صحيح' }, { status: 400 });
        }
        const settings = await getAttendanceSettings();
        const thresholdMinutes =
          parseHHMMToMinutes(settings.workStartTime, 9 * 60) + settings.gracePeriodMinutes;
        if (cap < thresholdMinutes) {
          return NextResponse.json(
            { error: `لا يمكن أن يكون سقف الإعفاء قبل نهاية فترة السماح (${formatHHMM(thresholdMinutes)})` },
            { status: 400 }
          );
        }
        exemptUntilMinutes = cap;
      }
    }

    const flag = await prisma.dayFlag.findUnique({ where: { date } });
    if (!flag) {
      return NextResponse.json({ error: 'لا يوجد اقتراح لهذا اليوم' }, { status: 404 });
    }
    if (flag.status !== 'SUGGESTED') {
      return NextResponse.json({ error: 'تمت مراجعة هذا اليوم مسبقاً' }, { status: 409 });
    }

    const updated = await prisma.dayFlag.update({
      where: { date },
      data: {
        status: action === 'approve' ? 'APPROVED' : 'REJECTED',
        reviewedById: reviewer.id,
        reviewedAt: new Date(),
        ...(exemptUntilMinutes !== undefined ? { exemptUntilMinutes } : {}),
      },
    });

    // تعليم إشعارات هذا اليوم كمقروءة عند القرار (اعتماداً كان أم رفضاً) عبر الحقل الصريح dayFlagDate،
    // مع احتياط نصي للصفوف القديمة فقط (dayFlagDate=null) التي أُنشئت قبل الحقل.
    const marked = await prisma.notification.updateMany({
      where: {
        type: 'NABD_SUGGESTED',
        OR: [
          { dayFlagDate: date },
          { dayFlagDate: null, message: { contains: formatArabicDay(date) } },
        ],
      },
      data: { read: true },
    });

    return NextResponse.json({ day: updated, notificationsMarkedRead: marked.count });
  } catch (error) {
    console.error('POST /api/nabd/days/[date] error:', error);
    return NextResponse.json({ error: 'خطأ في تحديث اليوم' }, { status: 500 });
  }
}
