import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifySession } from "@/lib/auth";
import { findActiveScreenToken, validateAllowedIpList } from "@/lib/screen-token-db";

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
    const data = await request.json();
    console.log('Company Settings API - Updating settings:', data);

    // تحقق رابط الشعار قبل أي كتابة: http(s) أو مسار نسبي يبدأ بـ / فقط
    const logoValidation = validateLogoUrl(data.logoUrl);
    if (!logoValidation.ok) {
      return NextResponse.json(
        { error: 'رابط الشعار غير صالح: يجب أن يكون رابط http(s) أو مساراً نسبياً يبدأ بـ /' },
        { status: 400 }
      );
    }
    const logoUrl = logoValidation.value;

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

    // نوافذ التسجيل (اختيارية عند الحفظ): أعداد صحيحة غير سالبة والانصراف المبكر منطقي
    const scanWindowFields: {
      checkInOpensMinutesBefore?: number;
      checkOutClosesMinutesAfter?: number;
      allowEarlyLeave?: boolean;
      correctionMonthlyLimit?: number;
      correctionDeadlineDays?: number;
    } = {};
    for (const field of ['correctionMonthlyLimit', 'correctionDeadlineDays'] as const) {
      if (data[field] !== undefined) {
        const value = Number(data[field]);
        if (!Number.isInteger(value) || value < 0 || value > 366) {
          return NextResponse.json(
            { error: 'قيم سياسة التصحيح غير صحيحة: يجب أن تكون أعداداً صحيحة غير سالبة' },
            { status: 400 }
          );
        }
        scanWindowFields[field] = value;
      }
    }
    for (const field of ['checkInOpensMinutesBefore', 'checkOutClosesMinutesAfter'] as const) {
      if (data[field] !== undefined) {
        const value = Number(data[field]);
        if (!Number.isInteger(value) || value < 0 || value > 1440) {
          return NextResponse.json(
            { error: 'قيم نوافذ التسجيل غير صحيحة: يجب أن تكون أعداداً صحيحة غير سالبة (دقائق)' },
            { status: 400 }
          );
        }
        scanWindowFields[field] = value;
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

    // Check if user has admin permissions (you might want to add proper auth here)
    // For now, we'll proceed without auth check as requested

    // Check if settings exist
    const existingSettings = await prisma.companySettings.findFirst({
      orderBy: { createdAt: 'desc' }
    });

    let settings;
    if (existingSettings) {
      // Update existing settings
      settings = await prisma.companySettings.update({
        where: { id: existingSettings.id },
        data: {
          companyName: data.companyName,
          logoUrl,
          workStartTime: data.workStartTime,
          workEndTime: data.workEndTime,
          gracePeriodMinutes: data.gracePeriodMinutes,
          ...scanWindowFields,
          ...(data.screenAllowedIps !== undefined ? { screenAllowedIps } : {}),
        }
      });
    } else {
      // Create new settings
      settings = await prisma.companySettings.create({
        data: {
          companyName: data.companyName,
          logoUrl,
          workStartTime: data.workStartTime,
          workEndTime: data.workEndTime,
          gracePeriodMinutes: data.gracePeriodMinutes,
          ...scanWindowFields,
          ...(data.screenAllowedIps !== undefined ? { screenAllowedIps } : {}),
        }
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
