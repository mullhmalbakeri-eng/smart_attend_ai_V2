import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';

// Proxy (Next 16) يعمل على Node.js افتراضياً — لذا التحقق القاعدي المباشر
// ممكن هنا عبر الدالة المشتركة نفسها المستخدمة في الراوترات:
// موجود + نشط + tokenVersion مطابقة، وإلا لا جلسة.

const ADMIN_ONLY_DASHBOARD_PATHS = [
  '/dashboard/users',
  '/dashboard/settings',
  '/dashboard/live-monitor',
  '/dashboard/reports',
  '/dashboard/employees',
  '/dashboard/departments',
  '/dashboard/attendance',
  '/dashboard/qr-generation',
];

const PUBLIC_API_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/me',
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

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (PUBLIC_PAGE_PATHS.has(pathname)) {
    return NextResponse.next();
  }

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
