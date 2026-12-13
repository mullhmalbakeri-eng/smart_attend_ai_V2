/**
 * خيارات كوكي الجلسة الموحدة لكل مسارات auth-token (دخول، /me، خروج).
 * - SameSite=Lax: كل طلبات التطبيق من نفس الأصل (apiFetch نسبي)، ولا مسار
 *   يعتمد على None؛ وكوكي توكن الشاشة مستقل Strict أصلاً.
 * - Secure مشروط بأن الاتصال HTTPS فعلياً (مباشر أو عبر بروكسي موثوق)،
 *   حتى يعمل الدخول على http://localhost وعلى IP الشبكة المحلية.
 * - المدد كما هي دون تغيير: موظف 30 يوماً، مدير/غيره 24 ساعة، وتطابق
 *   expiresIn في signSession (lib/auth.ts).
 */
export function sessionMaxAgeSeconds(role?: string | null): number {
  return role?.toUpperCase() === 'EMPLOYEE' ? 60 * 60 * 24 * 30 : 60 * 60 * 24;
}

export function isHttpsRequest(
  headers: { get(name: string): string | null },
  url: string,
): boolean {
  return (
    headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https' ||
    url.startsWith('https://')
  );
}

export function authCookieOptions(isHttps: boolean, maxAgeSeconds: number) {
  return {
    httpOnly: true,
    path: '/',
    sameSite: 'lax' as const,
    secure: isHttps,
    maxAge: maxAgeSeconds,
  };
}
