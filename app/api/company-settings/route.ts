import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifySession } from "@/lib/auth";
import { findActiveScreenToken, validateAllowedIpList } from "@/lib/screen-token-db";
import {
  GRACE_PERIOD_MINUTES_MAX,
  GRACE_PERIOD_MINUTES_MIN,
  isEndTimeAfterStart,
  isValidTimeHHMM,
  validateIntegerInRange,
} from "@/lib/company-settings-validation";

const DEFAULT_LOGO_URL = '/logo.png';

/**
 * رابط الشعار المقبول فقط: رابط http(s) صالح أو مسار نسبي يبدأ بـ /.
 * يُرفض: مسارات Windows (D:\... / C:/...) ومسارات الملفات وأي مخطط آخر
 * (file:, data:, javascript:...) والمسارات البروتوكولية النسبية (//...).
 * القيمة الفارغة/الغائبة تعني الافتراضي /logo.png.
 */
function validateLogoUrl(value: unknown): { ok: true; value: string } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, value: DEFAULT_LOGO_URL };
  if (typeof value !== 'string') return { ok: false };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: DEFAULT_LOGO_URL };
  if (/[\\\s]/.test(trimmed)) return { ok: false };
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? { ok: false } : { ok: true, value: trimmed };
  }
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:' ? { ok: true, value: trimmed } : { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function GET(request: NextRequest) {
  try {
    // بلا جلسة: لا يُسمح إلا بتوكن شاشة نشط غير ملغى (هيدر أو كوكي) — تحقق قاعدي هنا هو المرجع الوحيد
    const authCookie = request.cookies.get('auth-token')?.value;
    const session = authCookie ? await verifySession(authCookie) : null;
    if (!session) {
      const presented =
        request.headers.get('x-screen-token') ?? request.cookies.get('screen-token')?.value;
      const screenRow = presented ? await findActiveScreenToken(presented) : null;
      if (!screenRow) {
        return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
      }
    }

    const settings = await prisma.companySettings.findFirst({
      orderBy: { createdAt: 'desc' }
    });

    // الافتراضي /logo.png عند الغياب أو أي قيمة مخزنة غير صالحة (مثل مسارات Windows القديمة)
    const storedLogoCheck = settings ? validateLogoUrl(settings.logoUrl) : null;
    const settingsWithDefaultLogo = settings
      ? { ...settings, logoUrl: storedLogoCheck?.ok ? storedLogoCheck.value : DEFAULT_LOGO_URL }
      : settings;

    return NextResponse.json(
      { settings: settingsWithDefaultLogo },
      {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        }
      }
    );
  } catch (error) {
    console.error('Failed to fetch company settings:', error);
    return NextResponse.json(
      { error: 'Failed to fetch settings' },
      { 
        status: 500,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        }
      }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get('auth-token')?.value;
    const session = sessionToken ? await verifySession(sessionToken) : null;
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }
    if (session.role?.toUpperCase() !== 'ADMIN') {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    const data = await request.json();

    const existingSettings = await prisma.companySettings.findFirst({
      orderBy: { createdAt: 'desc' }
    });

    // تحقق رابط الشعار قبل أي كتابة (فقط عند تقديمه): http(s) أو مسار نسبي يبدأ بـ /
    const logoValidation = data.logoUrl === undefined ? null : validateLogoUrl(data.logoUrl);
    if (logoValidation && !logoValidation.ok) {
      return NextResponse.json(
        { error: 'رابط الشعار غير صالح: يجب أن يكون رابط http(s) أو مساراً نسبياً يبدأ بـ /' },
        { status: 400 }
      );
    }
    const logoUrl = logoValidation?.ok ? logoValidation.value : undefined;

    let companyName: string | undefined;
    if (data.companyName !== undefined) {
      if (typeof data.companyName !== 'string' || !data.companyName.trim()) {
        return NextResponse.json({ error: 'اسم الشركة مطلوب' }, { status: 400 });
      }
      if (data.companyName.trim().length > 200) {
        return NextResponse.json({ error: 'اسم الشركة طويل جداً (الحد الأقصى 200 حرفاً)' }, { status: 400 });
      }
      companyName = data.companyName.trim();
    }

    let workStartTime: string | undefined;
    if (data.workStartTime !== undefined) {
      if (!isValidTimeHHMM(data.workStartTime)) {
        return NextResponse.json({ error: 'وقت البداية غير صحيح: يجب أن يكون بصيغة HH:MM' }, { status: 400 });
      }
      workStartTime = data.workStartTime;
    }

    let workEndTime: string | undefined;
    if (data.workEndTime !== undefined) {
      if (!isValidTimeHHMM(data.workEndTime)) {
        return NextResponse.json({ error: 'وقت النهاية غير صحيح: يجب أن يكون بصيغة HH:MM' }, { status: 400 });
      }
      workEndTime = data.workEndTime;
    }

    if (workStartTime !== undefined || workEndTime !== undefined) {
      const candidateStartTime = workStartTime ?? existingSettings?.workStartTime ?? '09:00';
      const candidateEndTime = workEndTime ?? existingSettings?.workEndTime ?? '17:00';
      if (!isValidTimeHHMM(candidateStartTime) || !isValidTimeHHMM(candidateEndTime)) {
        return NextResponse.json({ error: 'وقت البداية/النهاية المخزّن غير صحيح' }, { status: 400 });
      }
      if (!isEndTimeAfterStart(candidateStartTime, candidateEndTime)) {
        return NextResponse.json({ error: 'وقت النهاية يجب أن يكون بعد وقت البداية' }, { status: 400 });
      }
    }

    let gracePeriodMinutes: number | undefined;
    if (data.gracePeriodMinutes !== undefined) {
      const check = validateIntegerInRange(
        data.gracePeriodMinutes,
        GRACE_PERIOD_MINUTES_MIN,
        GRACE_PERIOD_MINUTES_MAX,
        'السماح بالتأخير (دقائق)'
      );
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
      gracePeriodMinutes = check.value;
    }

    // قائمة الشبكات المسموحة للشاشة (اختيارية): فارغة تعني الكل مسموح
    let screenAllowedIps: string | null = null;
    if (data.screenAllowedIps !== undefined) {
      if (!validateAllowedIpList(data.screenAllowedIps)) {
        return NextResponse.json(
          { error: 'قائمة الشبكات المسموحة غير صالحة: يجب عناوين IPv4 أو شبكات CIDR مفصولة بفواصل' },
          { status: 400 }
        );
      }
      const trimmedIps = typeof data.screenAllowedIps === 'string' ? data.screenAllowedIps.trim() : '';
      screenAllowedIps = trimmedIps ? trimmedIps : null;
    }

    // كل الحقول الرقمية عند التقديم: عدد صحيح + حدود صريحة؛ الغياب يعني عدم التغيير
    const scanWindowFields: {
      checkInOpensMinutesBefore?: number;
      checkOutClosesMinutesAfter?: number;
      allowEarlyLeave?: boolean;
      correctionMonthlyLimit?: number;
      correctionDeadlineDays?: number;
    } = {};
    const integerFields = [
      { field: 'correctionMonthlyLimit', min: 0, max: 366, label: 'حد التصحيح الشهري' },
      { field: 'correctionDeadlineDays', min: 0, max: 366, label: 'مهلة التصحيح' },
      { field: 'checkInOpensMinutesBefore', min: 0, max: 1440, label: 'فتح الحضور قبل البداية' },
      { field: 'checkOutClosesMinutesAfter', min: 0, max: 1440, label: 'إغلاق الانصراف بعد النهاية' },
    ] as const;
    for (const { field, min, max, label } of integerFields) {
      if (data[field] !== undefined) {
        const check = validateIntegerInRange(data[field], min, max, label);
        if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
        scanWindowFields[field] = check.value;
      }
    }
    if (data.allowEarlyLeave !== undefined) {
      if (typeof data.allowEarlyLeave !== 'boolean') {
        return NextResponse.json(
          { error: 'قيمة السماح بالانصراف المبكر غير صحيحة' },
          { status: 400 }
        );
      }
      scanWindowFields.allowEarlyLeave = data.allowEarlyLeave;
    }

    const settingsPatch = {
      ...(companyName !== undefined ? { companyName } : {}),
      ...(data.logoUrl !== undefined ? { logoUrl } : {}),
      ...(workStartTime !== undefined ? { workStartTime } : {}),
      ...(workEndTime !== undefined ? { workEndTime } : {}),
      ...(gracePeriodMinutes !== undefined ? { gracePeriodMinutes } : {}),
      ...scanWindowFields,
      ...(data.screenAllowedIps !== undefined ? { screenAllowedIps } : {}),
    };

    let settings;
    if (existingSettings) {
      // Update existing settings — لا نلمس الحقول غير المقدمة
      settings = await prisma.companySettings.update({
        where: { id: existingSettings.id },
        data: settingsPatch,
      });
    } else {
      // Create new settings
      settings = await prisma.companySettings.create({
        data: {
          ...settingsPatch,
          logoUrl: logoUrl ?? DEFAULT_LOGO_URL,
        },
      });
    }

    console.log('Company Settings API - Settings updated:', settings);
    
    return NextResponse.json({
      success: true,
      message: 'Settings saved successfully',
      settings
    }, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      }
    });

  } catch (error) {
    console.error('Failed to save company settings:', error);
    console.error('Error details:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json(
      { 
        error: 'Failed to save settings',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { 
        status: 500,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        }
      }
    );
  }
}
