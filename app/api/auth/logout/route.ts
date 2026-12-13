import { NextRequest, NextResponse } from 'next/server';
import { authCookieOptions, isHttpsRequest } from '@/lib/auth-cookie';

export async function POST(request: NextRequest) {
  const response = NextResponse.json({ success: true });
  response.cookies.set(
    'auth-token',
    '',
    authCookieOptions(isHttpsRequest(request.headers, request.url), 0),
  );
  return response;
}
