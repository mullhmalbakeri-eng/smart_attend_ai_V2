import { SignJWT, jwtVerify } from 'jose';

// توكن شاشة العرض العامة (/attendance/display):
// — صلاحية دنيا فقط: توليد QR العرض (/api/attendance/generate-token) وجلب
//   اسم الشركة والشعار (/api/company-settings GET). لا إحصائيات ولا أسماء موظفين.
// — مدة طويلة (90 يوماً) ويُولَّد من الأدمن مرة واحدة، بدل جلسة أدمن تنتهي كل 24 ساعة.
// — مبني على jose ليعمل في Edge (middleware) وNode معاً.

const secretValue = process.env.QR_SECRET;
if (!secretValue) {
  throw new Error(
    "QR_SECRET is not set. Add it to .env (copy .env.example) before starting the app."
  );
}
const secret = new TextEncoder().encode(secretValue);

const SCREEN_TOKEN_SCOPE = 'display';
const SCREEN_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60; // 90 يوماً

export async function createScreenToken(jti?: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ scope: SCREEN_TOKEN_SCOPE, jti: jti ?? globalThis.crypto.randomUUID() })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(now)
    .setExpirationTime(now + SCREEN_TOKEN_TTL_SECONDS)
    .sign(secret);
}

export async function verifyScreenToken(token: string | null | undefined): Promise<boolean> {
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
    return payload.scope === SCREEN_TOKEN_SCOPE;
  } catch {
    return false;
  }
}
