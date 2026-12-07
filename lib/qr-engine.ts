import jwt from 'jsonwebtoken';

// Strong secret key for QR token signing — إلزامي، بلا قيمة افتراضية
const secretValue = process.env.QR_SECRET;
if (!secretValue) {
  throw new Error(
    "QR_SECRET is not set. Add it to .env (copy .env.example) before starting the app."
  );
}
export const QR_SECRET = secretValue;

export interface QRTokenPayload {
  uid: string; // Shortened from userId
  iat?: number;
  exp?: number;
}

// ما يُوقَّع على شاشة العرض العامة لا يحمل uid، ويحمل sid = معرّف صف توكن الشاشة المُصدِر
export interface QRSignedPayload extends QRTokenPayload {
  screen?: string;
  sid?: number;
}

/**
 * Verify QR token
 * @param token JWT token string
 * @returns Decoded payload or null if invalid
 */
export function verifyQRToken(token: string): QRSignedPayload | null {
  const result = verifyQRTokenWithReason(token);
  return result.payload;
}

export type QRRejectReason = 'expired' | 'bad_signature' | 'malformed' | 'other';

/**
 * تحقق مع تصنيف سبب الرفض (لسجل الخادم ورسائل العميل المفهومة) — بلا طباعة التوكن أبداً.
 * expired: انتهاء الصلاحية | bad_signature: توقيع خاطئ | malformed: صيغة خاطئة | other: غير ذلك
 */
export function verifyQRTokenWithReason(
  token: string
): { payload: QRSignedPayload; reason?: undefined } | { payload: null; reason: QRRejectReason } {
  try {
    const decoded = jwt.verify(token, QR_SECRET, {
      algorithms: ['HS256']
    }) as QRSignedPayload;

    return { payload: decoded };
  } catch (error) {
    const err = error as { name?: string; message?: string };
    if (err.name === 'TokenExpiredError') return { payload: null, reason: 'expired' };
    if (err.name === 'JsonWebTokenError') {
      const message = err.message ?? '';
      if (message === 'invalid signature') return { payload: null, reason: 'bad_signature' };
      if (message.includes('jwt malformed') || message === 'invalid token') {
        return { payload: null, reason: 'malformed' };
      }
    }
    return { payload: null, reason: 'other' };
  }
}

/** عمر رمز QR الشاشة بالثواني — الشاشة تجدّد عرضه كل 10 ثوانٍ */
export const SCREEN_QR_LIFETIME_SECONDS = 20;

/**
 * Sign a short-lived token for the public live-monitor display screen
 * @returns JWT token string (20 seconds)
 */
export function generateLiveMonitorToken(screenTokenId?: number): string {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    {
      screen: 'live-monitor',
      ...(screenTokenId !== undefined ? { sid: screenTokenId } : {}),
      iat: now,
      exp: now + SCREEN_QR_LIFETIME_SECONDS,
    },
    QR_SECRET,
    { algorithm: 'HS256' }
  );
}

/**
 * Check if token is expired
 * @param payload Decoded token payload
 * @returns boolean indicating if token is expired
 */
export function isTokenExpired(payload: QRTokenPayload): boolean {
  const now = Math.floor(Date.now() / 1000);
  const expirationTime = payload.exp;
  
  if (typeof expirationTime !== 'number') {
    return true; // Treat missing or invalid exp as expired
  }
  
  return expirationTime < now;
}

/**
 * Get remaining time in seconds
 * @param payload Decoded token payload
 * @returns Remaining seconds or 0 if expired
 */
export function getTokenRemainingTime(payload: QRTokenPayload): number {
  const now = Math.floor(Date.now() / 1000);
  const expirationTime = payload.exp;
  
  if (typeof expirationTime !== 'number') {
    return 0;
  }
  
  const remaining = expirationTime - now;
  return Math.max(0, remaining);
}
