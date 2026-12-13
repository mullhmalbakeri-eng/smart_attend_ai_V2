import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { signSession } from '@/lib/auth';
import { authCookieOptions, isHttpsRequest, sessionMaxAgeSeconds } from '@/lib/auth-cookie';
import { failedLoginState, isLoginLocked, lockRemainingMinutes } from '@/lib/login-lockout';
import { apiServerError } from '@/lib/api-error';

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || 'http://localhost:3000';

export async function POST(request: NextRequest) {
  try {
    const { email, password } = await request.json();
    const normalizedEmail = typeof email === "string" ? email.toLowerCase().trim() : "";
    
    if (!normalizedEmail || typeof password !== "string" || password.length === 0) {
      return NextResponse.json(
        { error: "بيانات الدخول غير مكتملة" }, 
        { 
          status: 400,
          headers: {
            'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          }
        }
      );
    }

    // Database query with error handling
    let user;
    try {
      user = await prisma.employee.findUnique({
        where: { email: normalizedEmail },
      });
    } catch (dbError) {
      const message = dbError instanceof Error ? dbError.message : String(dbError);
      const code = (dbError as { code?: string }).code;
      console.error("Error code:", code);
      console.error("Error message:", message);
      // التفاصيل أعلاه للخادم فقط — الرد لا يحمل أي رسالة داخلية
      return apiServerError("PRISMA DATABASE ERROR:", dbError, {
        message: "خطأ في الاتصال بقاعدة البيانات",
        headers: {
          'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        },
      });
    }

    if (!user) {
      return NextResponse.json(
        { error: "البريد الإلكتروني غير مسجل" },
        {
          status: 401,
          headers: {
            'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          }
        }
      );
    }

    if (!user.isActive) {
      return NextResponse.json(
        { error: "هذا الحساب معطّل، يرجى التواصل مع الإدارة" },
        {
          status: 401,
          headers: {
            'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          }
        }
      );
    }

    const lockedUntil = user.lockedUntil ?? null;
    if (lockedUntil && isLoginLocked(lockedUntil)) {
      return NextResponse.json(
        {
          error: `حسابك مقفل مؤقتاً بسبب محاولات خاطئة. حاول بعد ${lockRemainingMinutes(lockedUntil)} دقيقة`,
          lockedUntil,
          retryAfterMinutes: lockRemainingMinutes(lockedUntil),
        },
        {
          status: 429,
          headers: {
            'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          }
        }
      );
    }

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      const expiredLockReset = lockedUntil && !isLoginLocked(lockedUntil);
      const currentAttempts = expiredLockReset ? 0 : (user.failedLoginAttempts ?? 0);
      const lockout = failedLoginState(currentAttempts);

      await prisma.employee.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: lockout.failedLoginAttempts,
          lockedUntil: lockout.lockedUntil,
        },
      });

      if (lockout.lockedUntil) {
        return NextResponse.json(
          {
            error: `تم قفل الحساب مؤقتاً بعد 5 محاولات خاطئة. حاول بعد ${lockRemainingMinutes(lockout.lockedUntil)} دقيقة`,
            lockedUntil: lockout.lockedUntil,
            retryAfterMinutes: lockRemainingMinutes(lockout.lockedUntil),
          },
          {
            status: 429,
            headers: {
              'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
              'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
              'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            }
          }
        );
      }

      return NextResponse.json(
        { error: "كلمة المرور غير صحيحة" },
        {
          status: 401,
          headers: {
            'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          }
        }
      );
    }

    if ((user.failedLoginAttempts ?? 0) > 0 || user.lockedUntil) {
      await prisma.employee.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockedUntil: null },
      });
    }
    
    const token = await signSession({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      v: user.tokenVersion,
    });

    const response = NextResponse.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        roleUpper: user.role?.toUpperCase() || user.role
      }
    }, {
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      }
    });

    response.cookies.set(
      'auth-token',
      token,
      // SameSite=Lax وSecure مشروط بـHTTPS (المدد كما هي في sessionMaxAgeSeconds)
      authCookieOptions(isHttpsRequest(request.headers, request.url), sessionMaxAgeSeconds(user.role)),
    );

    return response;

  } catch (error) {
    console.error("Login API Error:", error);
    return NextResponse.json(
      { error: "خطأ في الاتصال بقاعدة البيانات" }, 
      { 
        status: 500,
        headers: {
          'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        }
      }
    );
  }
}

// Handle OPTIONS requests for CORS preflight
export async function OPTIONS() {
  return NextResponse.json(
    {},
    {
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
    }
  );
}
