import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { format } from "date-fns";
import { arEG } from "date-fns/locale";
import { verifySession } from "@/lib/auth";
import { verifyQRTokenWithReason, type QRRejectReason } from "@/lib/qr-engine";
import { getAttendanceSettings, computeAttendanceStatus } from "@/lib/attendance-logic";
import { runNabdForDate, formatDateKey } from "@/lib/nabd/exceptional-day";

export async function POST(request: NextRequest) {
  try {
    const authToken = request.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;

    if (!session) {
      return NextResponse.json({ error: "غير مسجل دخول" }, { status: 401 });
    }

    const { token } = await request.json();

    if (!token) {
      return NextResponse.json({ error: "Token is required" }, { status: 400 });
    }

    // تحقق من الـ token JWT (يتضمن التحقق من الانتهاء) — التحقق بساعة الخادم دائماً
    const verified = verifyQRTokenWithReason(token);
    if (!verified.payload) {
      const reason: QRRejectReason = verified.reason ?? 'other';
      // سجل سبب الرفض فقط — لا يُطبع التوكن نفسه أبداً
      console.warn(`[qr-scan] rejected reason=${reason}`);
      const messages: Record<QRRejectReason, string> = {
        expired: 'انتهت صلاحية الرمز — امسح الرمز الجديد المعروض على الشاشة',
        bad_signature: 'الكود غير صالح — تأكد من مسح رمز الشاشة كاملاً دون اهتزاز',
        malformed: 'رمز غير مقروء — وجّه الكاميرا نحو رمز الشاشة كاملاً',
        other: 'تعذّر التحقق من الرمز — حاول مجدداً',
      };
      return NextResponse.json({ error: messages[reason], reason }, { status: 401 });
    }
    const decoded = verified.payload;

    // تحقق إذا كان token من الشاشة العامة (live-monitor)
    let dbToken = null;
    if (decoded.screen === 'live-monitor') {
      // Token من الشاشة العامة - لا يوجد تحقق في DB
      // ننتقل مباشرة للبحث عن الموظف
    } else {
      // Token من موظف - تحقق في قاعدة البيانات
      dbToken = await prisma.qrToken.findFirst({
        where: {
          token: token,
          isUsed: false,
          expiresAt: {
            gt: new Date()
          }
        }
      });

      if (!dbToken) {
        return NextResponse.json(
          {
            error: 'QR Code منتهي الصلاحية أو مستخدم مسبقاً، يرجى مسح QR جديد'
          },
          { status: 400 }
        );
      }
    }

    // ابحث عن الموظف بالـ email
    const employee = await prisma.employee.findUnique({
      where: { email: session.email },
      select: { id: true, name: true, email: true, isActive: true }
    });

    if (!employee) {
      return NextResponse.json({ error: "الموظف غير موجود" }, { status: 404 });
    }

    // الموظف المعطّل لا يُسمح له بالمسح مهما كانت الجلسة صالحة
    if (!employee.isActive) {
      return NextResponse.json({ error: "هذا الحساب معطّل، تواصل مع الإدارة" }, { status: 403 });
    }

    // تحقق من عدم التكرار خلال 5 دقائق
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const recentScan = await prisma.attendance.findFirst({
      where: {
        employeeId: employee.id,
        timestamp: { gte: fiveMinutesAgo }
      },
      orderBy: { timestamp: 'desc' }
    });

    if (recentScan) {
      return NextResponse.json({
        error: "يرجى الانتظار قليلاً قبل المسح مرة أخرى",
        lastScanTime: recentScan.timestamp
      }, { status: 429 });
    }

    // تحديد نوع الحضور IN/OUT
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const lastAttendance = await prisma.attendance.findFirst({
      where: {
        employeeId: employee.id,
        timestamp: { gte: today, lt: tomorrow }
      },
      orderBy: { timestamp: 'desc' }
    });

 if (lastAttendance && lastAttendance.type === 'OUT') {
  return NextResponse.json({
    error: "🎉 لقد أكملت يومك بنجاح! سجلت دخولاً وخروجاً اليوم.",
    type: "completed"
  }, { status: 429 });
}

const attendanceType = !lastAttendance ? 'IN' : 'OUT';

    // رسالة مختلفة لكل حالة
    const message = attendanceType === 'IN' 
      ? 'تم تسجيل الحضور بنجاح' 
      : 'تم تسجيل الخروج بنجاح';

    // جلب إعدادات الشركة وحساب الحضور بالمنطق الموحد (lib/attendance-logic)
    const settings = await getAttendanceSettings();
    const attendanceStatus = computeAttendanceStatus(attendanceType, new Date(), settings);

    // إنشاء سجل الحضور
    const attendance = await prisma.attendance.create({
      data: {
        employeeId: employee.id,
        timestamp: new Date(),
        type: attendanceType,
        status: attendanceStatus,
        date: new Date()
      },
      include: {
        employee: { select: { id: true, name: true } }
      }
    });

    // علّم الـ token كمستخدم فوراً (فقط إذا كان من موظف)
    if (dbToken) {
      await prisma.qrToken.update({
        where: { id: dbToken.id },
        data: { isUsed: true }
      });
    }

    // نبض — فحص خفيف لليوم (يتخطى إن كان اليوم مفحوصاً مؤخراً)؛
    // لا يقرّر شيئاً تلقائياً، يكتفي باقتراح ينتظر موافقة الأدمن.
    try {
      await runNabdForDate(formatDateKey(new Date()));
    } catch (nabdError) {
      console.error('Nabd check skipped:', nabdError);
    }

    return NextResponse.json({
      success: true,
      message,
      employeeName: attendance.employee.name,
      attendanceStatus,
      attendance: {
        id: attendance.id,
        type: attendanceType,
        status: attendanceStatus,
        time: format(new Date(attendance.timestamp), "HH:mm:ss", { locale: arEG }),
        date: format(new Date(attendance.timestamp), "yyyy-MM-dd")
      }
    });

  } catch (error) {
    console.error("QR Scanner Error:", error);
    return NextResponse.json({
      error: "خطأ في الخادم",
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}