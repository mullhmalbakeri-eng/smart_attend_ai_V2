import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';

// الـproxy لا يستطيع استخدام Prisma (يعمل خارج Node الكامل هنا)، لذا:
// 1) نتحقق من توقيع JWT وصلاحيته محلياً، ثم
// 2) نتحقق قاعدياً (نشط + tokenVersion) عبر جلب داخلي لـ/api/auth/me
//    (مسار عام في الـmiddleware فلا تكرار) — والراوترات نفسها تعيد التحقق
//    القاعدي عبر verifySession في lib/auth قبل أي بيانات.

const sessionSecretValue = process.env.SESSION_SECRET;
const sessionSecret = sessionSecretValue
  ? new TextEncoder().encode(sessionSecretValue)
  : null;

interface MiddlewareSession {
  id: number;
  email: string;
  name: string;
  role: string;
}

async function verifySignature(token: string): Promise<MiddlewareSession | null> {
  if (!sessionSecret) return null;
  try {
    const { payload } = await jwtVerify(token, sessionSecret);
    return {
      id: Number(payload.id),
      email: String(payload.email ?? ''),
      name: String(payload.name ?? ''),
      role: String(payload.role ?? ''),
    };
  } catch {
    return null;
  }
}

async function resolveDbSession(
  request: NextRequest,
  token: string
): Promise<MiddlewareSession | null> {
  const signed = await verifySignature(token);
  if (!signed) return null;
  try {
    const res = await fetch(new URL('/api/auth/me', request.url), {
      headers: { cookie: `auth-token=${token}` },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      user?: { id: number; email: string; name: string; role: string };
    } | null;
    if (!data?.user) return signed;
    return {
      id: data.user.id,
      email: data.user.email,
      name: data.user.name,
      role: data.user.role,
    };
  } catch {
    // تعذر الجلب الداخلي: fallback للتوقيع فقط؛ الراوترات واللوحة تتحققان قاعدياً أيضاً
    return signed;
  }
}

const ADMIN_ONLY_DASHBOARD_PATHS = [
  '/dashboard/users',
  '/dashboard/settings',
  '/dashboard/live-monitor',
  '/dashboard/reports',
];

const PUBLIC_API_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/me',
  '/api/auth/forgot-password',
]);

const ADMIN_API_PREFIXES = [
  '/api/departments',
  '/api/employees',
  '/api/upload',
  '/api/nabd',
];

// مسارات شاشة العرض العامة المسموحة بتوكن الشاشة فقط (GET فقط):
// توليد رمز QR + البيانات العامة الدنيا (اسم الشركة والشعار عبر company-settings).
// أي مسار آخر (إحصائيات/موظفون/إجازات/إشعارات/حضور…) يُرفض 401 بلا جلسة.
const DISPLAY_SCREEN_API_PATHS = new Set([
  '/api/attendance/generate-token',
  '/api/company-settings',
]);

function isAdmin(session: { role?: string } | null): boolean {
  return session?.role?.toUpperCase() === 'ADMIN';
}

// صفحات عامة: لا تحويل منها/إليها بناءً على وجود الكوكي وحده.
const PUBLIC_PAGE_PATHS = new Set(['/login']);

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (PUBLIC_PAGE_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  const token = request.cookies.get('auth-token')?.value;

  // ---------- API routes ----------
  if (pathname.startsWith('/api/')) {
    // CORS preflight never carries credentials
    if (request.method === 'OPTIONS') {
      return NextResponse.next();
    }

    if (PUBLIC_API_PATHS.has(pathname)) {
      return NextResponse.next();
    }

    // مسارات الشاشة العامة تمر إلى الراوتر فقط؛ الراوتر يتحقق من التوكن في القاعدة
    // (هاش + إلغاء + انتهاء). لا يوجد أي قبول بالتوقيع وحده (توكنات JWT قديمة بلا صف مستحيلة).
    const isScreenGet =
      request.method === 'GET' && DISPLAY_SCREEN_API_PATHS.has(pathname);
    const isScreenExchange =
      request.method === 'POST' &&
      pathname === '/api/attendance/screen-token/exchange';
    if (isScreenGet || isScreenExchange) {
      return NextResponse.next();
    }

    if (!token) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const session = await resolveDbSession(request, token);
    if (!session) {
      return NextResponse.json({ error: 'غير مسجل دخول' }, { status: 401 });
    }

    const needsAdmin =
      ADMIN_API_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
      (pathname === '/api/company-settings' && request.method !== 'GET') ||
      // /api/leaves/<id> is the review endpoint (admin only) —
      // the bare /api/leaves list/create stays available to every employee
      pathname.startsWith('/api/leaves/');

    if (needsAdmin && !isAdmin(session)) {
      return NextResponse.json({ error: 'غير مصرح لك بهذا الإجراء' }, { status: 403 });
    }

    return NextResponse.next();
  }

  // ---------- Dashboard pages ----------
  const session = token ? await resolveDbSession(request, token) : null;
  if (!session) {
    // غير المسجّل إلى الدخول، مع الاحتفاظ بالوجهة المطلوبة (مثلاً صفحة المسح
    // عند فتح الـ PWA من start_url) ليعود إليها بعد الدخول.
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', `${pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(loginUrl);
  }

  const isAdminOnlyPath = ADMIN_ONLY_DASHBOARD_PATHS.some((path) =>
    pathname.startsWith(path)
  );

  if (isAdminOnlyPath && !isAdmin(session)) {
    const scanUrl = new URL('/dashboard/scan', request.url);
    return NextResponse.redirect(scanUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/api/:path*', '/login'],
};
