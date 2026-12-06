import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { verifyScreenToken } from '@/lib/screen-token';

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

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get('auth-token')?.value;
  const session = token ? await verifySession(token) : null;

  // ---------- API routes ----------
  if (pathname.startsWith('/api/')) {
    // CORS preflight never carries credentials
    if (request.method === 'OPTIONS') {
      return NextResponse.next();
    }

    if (PUBLIC_API_PATHS.has(pathname)) {
      return NextResponse.next();
    }

    if (!session) {
      // شاشة العرض العامة: توكن مخصص (هيدر أو كوكي httpOnly بعد الاستبدال) بدل جلسة أدمن.
      // الـ middleware يتحقق من التوقيع فقط؛ الإلغاء/الانتهاء/التدوير يفحصه الراوتر من القاعدة.
      const screenToken =
        request.headers.get('x-screen-token') ?? request.cookies.get('screen-token')?.value;
      if (
        request.method === 'GET' &&
        DISPLAY_SCREEN_API_PATHS.has(pathname) &&
        (await verifyScreenToken(screenToken))
      ) {
        return NextResponse.next();
      }
      // استبدال رابط الشاشة مرة واحدة: POST وحيد مسموح بالتوكن قبل وجود الكوكي
      if (
        request.method === 'POST' &&
        pathname === '/api/attendance/screen-token/exchange' &&
        (await verifyScreenToken(screenToken))
      ) {
        return NextResponse.next();
      }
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
  if (!session) {
    const loginUrl = new URL('/login', request.url);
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
  matcher: ['/dashboard/:path*', '/api/:path*'],
};
