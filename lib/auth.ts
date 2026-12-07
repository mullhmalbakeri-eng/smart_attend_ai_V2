import { SignJWT, jwtVerify } from "jose";
import { prisma } from "./prisma";

const secretValue = process.env.SESSION_SECRET;
if (!secretValue) {
  throw new Error(
    "SESSION_SECRET is not set. Add it to .env (copy .env.example) before starting the app."
  );
}
const secret = new TextEncoder().encode(secretValue);

export interface SessionPayload {
  id: number;
  email: string;
  name: string;
  role: string;
  /** نسخة الجلسة عند الإصدار — تُقارن بقاعدة البيانات في verifySession */
  v?: number;
}

export async function signSession(payload: SessionPayload): Promise<string> {
  // EMPLOYEE: 30 يوماً — ADMIN (وأي دور آخر): 24 ساعة كما كان
  const expiresIn = payload.role?.toUpperCase() === "EMPLOYEE" ? "30d" : "24h";
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(secret);
}

export async function verifySession(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, secret);
    const id = typeof payload.id === "number" ? payload.id : Number(payload.id);
    if (!Number.isInteger(id)) return null;

    // فحص قاعدي فوري في كل تحقق: الحساب موجود ونشط، ونسخة الجلسة لم تُبطل
    // (رفع tokenVersion عند تغيير كلمة المرور/الدور أو التعطيل يقتل التوكنات الأقدم فوراً).
    // التوكنات السابقة للميزة بلا v تُعامل كنسخة 0 (توافق حتى انتهائها الطبيعي).
    const employee = await prisma.employee.findUnique({
      where: { id },
      select: { id: true, email: true, name: true, role: true, isActive: true, tokenVersion: true },
    });
    if (!employee || !employee.isActive) return null;
    const tokenVersion = typeof payload.v === "number" ? payload.v : 0;
    if (tokenVersion !== employee.tokenVersion) return null;

    return {
      id: employee.id,
      email: employee.email,
      name: employee.name,
      role: employee.role,
      v: employee.tokenVersion,
    };
  } catch {
    return null;
  }
}
