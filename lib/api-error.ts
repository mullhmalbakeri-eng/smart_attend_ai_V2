import { NextResponse } from "next/server";

// ردود الأخطاء في /api: التفاصيل الكاملة (رسالة Prisma/المسارات/الـ stack) تُنشر
// في console.error على الخادم فقط، والعميل لا يستلم إلا رسالة عربية عامة.
export const GENERIC_API_ERROR = "خطأ في الخادم، يرجى المحاولة لاحقاً";

export function logApiError(context: string, error: unknown): void {
  console.error(context, error);
}

export function apiServerError(
  context: string,
  error: unknown,
  options: { message?: string; status?: number; headers?: HeadersInit } = {}
): NextResponse {
  logApiError(context, error);
  return NextResponse.json(
    { error: options.message ?? GENERIC_API_ERROR },
    { status: options.status ?? 500, headers: options.headers }
  );
}
