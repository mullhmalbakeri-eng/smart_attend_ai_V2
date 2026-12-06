import { SignJWT } from 'jose';

// توكن شاشة العرض العامة (/attendance/display):
// — صلاحية دنيا فقط: توليد QR العرض (/api/attendance/generate-token) وجلب
//   اسم الشركة والشعار (/api/company-settings GET). لا إحصائيات ولا أسماء موظفين.
// — مدة طويلة (90 يوماً) ويُولَّد من الأدمن مرة واحدة، بدل جلسة أدمن تنتهي كل 24 ساعة.
// — يُنشأ هنا ويُخزَّن هاشه في القاعدة (lib/screen-token-db)؛ التحقق القاعدي هو
//   المرجع الوحيد — لا يوجد أي تحقق عديم الحالة بالتوقيع وحده في أي مكان،
//   لذا توكنات JWT القديمة (بلا صف في القاعدة) مرفوضة في كل المسارات.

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

