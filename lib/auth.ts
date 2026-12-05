import { SignJWT, jwtVerify } from "jose";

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
}

export async function signSession(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(secret);
}

export async function verifySession(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}
