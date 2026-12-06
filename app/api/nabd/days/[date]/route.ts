import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifySession } from '@/lib/auth';
import { formatArabicDay, isValidDateKey } from '@/lib/nabd/exceptional-day';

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
      },
    });

    // تعليم إشعارات هذا اليوم كمقروءة عند القرار (اعتماداً كان أم رفضاً).
    // لا يوجد حقل يربط الإشعار بالتاريخ، فالربط الحالي نصي عبر صيغة التاريخ داخل الرسالة
    // (نفس formatArabicDay المستخدمة في بناء الرسالة) — الحل البنيوي المقترح لاحقاً:
    // حقل Notification.dayFlagDate (String?) يُملأ عند الإنشاء ويُستعلم به مباشرة (يحتاج migration وموافقة).
    const marked = await prisma.notification.updateMany({
      where: {
        type: 'NABD_SUGGESTED',
        message: { contains: formatArabicDay(date) },
      },
      data: { read: true },
    });

    return NextResponse.json({ day: updated, notificationsMarkedRead: marked.count });
  } catch (error) {
    console.error('POST /api/nabd/days/[date] error:', error);
    return NextResponse.json({ error: 'خطأ في تحديث اليوم' }, { status: 500 });
  }
}
