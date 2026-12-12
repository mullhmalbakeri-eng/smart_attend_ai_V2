import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { format } from "date-fns";
import { arEG } from "date-fns/locale";
import { verifySession } from "@/lib/auth";
import { verifyQRTokenWithReason, type QRRejectReason } from "@/lib/qr-engine";
import { getAttendanceSettings, computeAttendanceStatus } from "@/lib/attendance-logic";
import { runNabdForDate, formatDateKey, isWeekend } from "@/lib/nabd/exceptional-day";
import { decideScanWindow, parseHHMMToMinutes } from "@/lib/day-summary";
import { apiServerError } from "@/lib/api-error";

export async function POST(request: NextRequest) {
  try {
    const authToken = request.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;

    if (!session) {
      return NextResponse.json({ error: "غير مسجل دخول" }, { status: 401 });
    }

    const { token, confirmEarlyLeave } = await request.json();

    if (!token) {
      return NextResponse.json({ error: "الرجاء إرفاق رمز المسح" }, { status: 400 });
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

    // مصدر الرمز إلزامي: لا يُقبل إلا رمز شاشة موقّع بحقل مُصدِر (sid لصف توكن شاشة
    // نشط في القاعدة) أو رمز موظف بجلسة مدير. رمز موظف بجلسة موظف مرفوض ولو كان لصاحبه.
    const employee = await prisma.employee.findUnique({
      where: { email: session.email },
      select: { id: true, name: true, email: true, isActive: true, role: true }
    });

    if (!employee) {
      return NextResponse.json({ error: "الموظف غير موجود" }, { status: 404 });
    }

    // الموظف المعطّل لا يُسمح له بالمسح مهما كانت الجلسة صالحة
    if (!employee.isActive) {
      return NextResponse.json({ error: "هذا الحساب معطّل، تواصل مع الإدارة" }, { status: 403 });
    }

    // المقبول الوحيد: رمز شاشة موقّع بحقل مُصدِر (sid) لصف توكن شاشة نشط في القاعدة.
    // رموز الموظفين (uid) مرفوضة لأي جلسة — حتى المدير — بعد حذف مسار توليدها.
    if (decoded.screen !== 'live-monitor') {
      console.warn('[qr-scan] rejected reason=not_screen_token');
      return NextResponse.json(
        { error: 'هذا الرمز ليس رمز شاشة العرض — امسح الرمز المعروض على الشاشة', reason: 'not_screen_token' },
        { status: 401 }
      );
    }
    const sid = typeof decoded.sid === 'number' ? decoded.sid : null;
    const screenRow = sid
      ? await prisma.screenToken.findUnique({
          where: { id: sid },
          select: { id: true, revokedAt: true, expiresAt: true },
        })
      : null;
    if (!screenRow || screenRow.revokedAt || (screenRow.expiresAt && screenRow.expiresAt <= new Date())) {
      console.warn('[qr-scan] rejected reason=screen_token_invalid');
      return NextResponse.json(
        { error: 'رمز الشاشة لم يعد صالحاً — افتح رابط الشاشة الجديد من الإعدادات', reason: 'screen_token_invalid' },
        { status: 401 }
      );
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

    const settings = await getAttendanceSettings();

    const todayRecords = await prisma.attendance.findMany({
      where: {
        employeeId: employee.id,
        timestamp: { gte: today, lt: tomorrow }
      },
      select: { type: true, timestamp: true, supersededByCorrectionRequestId: true },
      orderBy: { timestamp: 'asc' }
    });
    // المستبدَل بتصحيح لا يُحسب في قرار النافذة — المعتمد وحده هو المعتمد
    const countedToday = todayRecords.filter((r) => r.supersededByCorrectionRequestId == null);
    const firstInToday =
      countedToday.find((r) => r.type === 'IN')?.timestamp ?? null;
    const hasOutToday = countedToday.some((r) => r.type === 'OUT');

    // قرار النافذة الوحيد: IN أو OUT أو رفض بسبب محدد — الرفض لا ينشئ أي سجل
    const decision = decideScanWindow({
      now: new Date(),
      settings,
      firstInToday,
      hasOutToday,
      confirmEarlyLeave: confirmEarlyLeave === true,
    });
    if (decision.kind === 'REJECTED') {
      return NextResponse.json(
        {
          error: decision.message,
          reason: decision.reason,
          requiresConfirmation: decision.requiresConfirmation ?? false,
        },
        { status: decision.reason === 'ALREADY_COMPLETED' ? 429 : 409 }
      );
    }
    const attendanceType = decision.kind;

    // سياق الدخول: إجازة معتمدة اليوم أو عطلة أسبوعية — يُسجَّل ولا يُحسب تأخيراً
    const todayKey = formatDateKey(today);
    const weekendToday = isWeekend(todayKey);
    const approvedLeaveToday = attendanceType === 'IN'
      ? await prisma.leaveRequest.findFirst({
          where: {
            employeeId: employee.id,
            status: 'APPROVED',
            startDate: { lt: tomorrow },
            endDate: { gte: today },
          },
          select: { id: true },
        })
      : null;
    const notCountedLate = attendanceType === 'IN' && (approvedLeaveToday !== null || weekendToday);

    // رسالة مختلفة لكل حالة
    const message =
      attendanceType === 'IN'
        ? approvedLeaveToday
          ? 'تم تسجيل حضورك — أنت في إجازة معتمدة اليوم'
          : weekendToday
            ? 'تم تسجيل حضورك — يوم عطلة'
            : 'تم تسجيل الحضور بنجاح'
        : 'تم تسجيل الخروج بنجاح';

    // الحالة تُحسب في الخادم دائماً؛ سياق الإجازة/العطلة لا يُحسب تأخيراً
    const computedStatus = computeAttendanceStatus(attendanceType, new Date(), settings);
    const attendanceStatus = notCountedLate ? 'ON_TIME' : computedStatus;

    // مدة التأخير للدخول المتأخر — من بداية الدوام نفسها (لا من نهاية السماح)،
    // وتُحسب في الخادم من طابع السجل لتُعرض كما هي في بطاقة التأخير.
    const arrivalDate = new Date();
    const arrivalMinutes =
      arrivalDate.getHours() * 60 + arrivalDate.getMinutes() + arrivalDate.getSeconds() / 60;
    const workStartMinutes = parseHHMMToMinutes(settings.workStartTime, 9 * 60);
    const lateDurationMinutes =
      attendanceType === 'IN' && attendanceStatus === 'LATE'
        ? Math.max(0, arrivalMinutes - workStartMinutes)
        : null;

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
        date: format(new Date(attendance.timestamp), "yyyy-MM-dd"),
        lateDurationMinutes,
        workStartTime: settings.workStartTime
      }
    });

  } catch (error) {
    // التفاصيل الكاملة تُسجَّل هنا على الخادم فقط — لا تُعاد للعميل
    return apiServerError("QR Scanner Error:", error, { message: "خطأ في الخادم، يرجى المحاولة لاحقاً" });
  }
}