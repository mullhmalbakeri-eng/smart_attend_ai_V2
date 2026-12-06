import { createHash } from 'node:crypto';
import { prisma } from './prisma';
import { createScreenToken } from './screen-token';

// توكنات شاشة العرض العامة في القاعدة (Node فقط — لا تُستورد من middleware/Edge):
// يُخزَّن هاش SHA-256 للتوكن فقط، والتحقق يفحص revokedAt وexpiresAt في القاعدة.
// التوكن نفسه JWT موقّع (jose) إضافة للهاش — التوقيع وحده لا يكفي بعد الإلغاء.

// ── الهاش ────────────────────────────────────────────────────────────────────
export function hashScreenToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// ── إنشاء / بحث / تدوير ──────────────────────────────────────────────────────
export interface CreatedScreenToken {
  id: number;
  token: string;
  expiresAt: Date;
}

export async function createScreenTokenRecord(label: string | null): Promise<CreatedScreenToken> {
  const token = await createScreenToken();
  const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
  const record = await prisma.screenToken.create({
    data: {
      tokenHash: hashScreenToken(token),
      label,
      expiresAt,
    },
    select: { id: true },
  });
  return { id: record.id, token, expiresAt };
}

/** يبحث بالهاش ويفحص الإلغاء والانتهاء — يعيد الصف فقط إن كان التوكن صالحاً الآن */
export async function findActiveScreenToken(token: string | null | undefined) {
  if (!token) return null;
  const row = await prisma.screenToken.findUnique({
    where: { tokenHash: hashScreenToken(token) },
  });
  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt && row.expiresAt <= new Date()) return null;
  return row;
}

/**
 * تدوير التوكن عند الاستبدال: يُصدَر توكن جديد بنفس الصف ويُحدَّث الهاش،
 * فيبطل التوكن القديم (الرابط) فوراً ويبقى الكوكي الجديد هو المعتمد.
 */
export async function rotateScreenToken(
  rowId: number,
  ip: string | null
): Promise<string> {
  const token = await createScreenToken();
  await prisma.screenToken.update({
    where: { id: rowId },
    data: {
      tokenHash: hashScreenToken(token),
      lastUsedAt: new Date(),
      lastIp: ip,
    },
  });
  return token;
}

/** تسجيل آخر استعمال (IP + وقت) عند توليد QR ناجح */
export async function touchScreenToken(rowId: number, ip: string | null): Promise<void> {
  await prisma.screenToken.update({
    where: { id: rowId },
    data: { lastUsedAt: new Date(), lastIp: ip },
  });
}

// ── IP المسموح ───────────────────────────────────────────────────────────────
/**
 * عنوان IP العميل لأغراض قائمة الشاشة المسموحة.
 *
 * لا نثق برؤوس البروكسي المُرسلة من العميل إلا عند ضبط TRUSTED_PROXY_HEADER
 * في بيئة الخادم (اسم الرأس الذي يضعه البروكسي الموثوق نفسه، مثل
 * cf-connecting-ip عند Cloudflare أو x-forwarded-for عند بروكسي معروف):
 * عندها يُقرأ أول قيمة من ذلك الرأس فقط.
 *
 * بدون هذا الإعداد: تُتجاهل رؤوس البروكسي كلها ويكون الناتج null.
 * السبب: X-Forwarded-For الذي يرسله العميل يصلنا كما هو بلا أي إضافة من الخادم
 * (تم التحقق حياً: رأس واحد مزيّف بعنوان القائمة اجتاز الفحص بمنطق "آخر قفزة")،
 * وrequest.ip غير متوفر في الاستضافة الذاتية — فلا توجد طريقة موثوقة لقراءة
 * عنوان الاتصال الفعلي من الرؤوس. الناتج null يعني رفضاً آمناً (fail-closed)
 * عند وجود قائمة سماح؛ ولتفعيل القائمة فعلياً اضبط TRUSTED_PROXY_HEADER.
 */
export function getClientIp(headers: Headers): string | null {
  const trustedHeader = process.env.TRUSTED_PROXY_HEADER?.trim().toLowerCase();
  if (!trustedHeader) return null;
  const value = headers.get(trustedHeader);
  if (value) {
    const first = value.split(',')[0]?.trim();
    if (first) return normalizeIp(first);
  }
  return null;
}

function normalizeIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice('::ffff:'.length) : ip;
}

function parseIpv4(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8) + octet;
  }
  return value >>> 0;
}

export function parseAllowedIpEntries(list: string | null | undefined): string[] {
  if (!list) return [];
  return list
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** كل إدخال: IPv4 صريح أو شبكة CIDR (a.b.c.d/prefix) صالحة */
export function validateAllowedIpList(list: string | null | undefined): boolean {
  if (list === null || list === undefined) return true;
  if (typeof list !== 'string') return false;
  for (const entry of parseAllowedIpEntries(list)) {
    const slash = entry.indexOf('/');
    if (slash === -1) {
      if (parseIpv4(entry) === null) return false;
    } else {
      const ipPart = entry.slice(0, slash);
      const prefixPart = entry.slice(slash + 1);
      if (parseIpv4(ipPart) === null) return false;
      if (!/^\d{1,2}$/.test(prefixPart)) return false;
      const prefix = Number(prefixPart);
      if (prefix > 32) return false;
    }
  }
  return true;
}

export function isIpAllowed(ip: string | null, allowedList: string | null | undefined): boolean {
  const entries = parseAllowedIpEntries(allowedList);
  if (entries.length === 0) return true; // بلا قائمة = الكل مسموح
  if (!ip) return false;
  const clientIp = parseIpv4(normalizeIp(ip));
  for (const entry of entries) {
    const slash = entry.indexOf('/');
    if (slash === -1) {
      if (normalizeIp(entry) === normalizeIp(ip)) return true;
      continue;
    }
    if (clientIp === null) continue;
    const networkIp = parseIpv4(entry.slice(0, slash));
    const prefix = Number(entry.slice(slash + 1));
    if (networkIp === null || !Number.isFinite(prefix)) continue;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    if ((clientIp & mask) === (networkIp & mask)) return true;
  }
  return false;
}

/** هل IP هذا الطلب ضمن قائمة الشاشة المسموحة في الإعدادات؟ */
export async function isScreenIpAllowed(ip: string | null): Promise<boolean> {
  const settings = await prisma.companySettings.findFirst({
    orderBy: { createdAt: 'desc' },
    select: { screenAllowedIps: true },
  });
  return isIpAllowed(ip, settings?.screenAllowedIps);
}
