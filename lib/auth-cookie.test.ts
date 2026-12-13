import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { authCookieOptions, isHttpsRequest, sessionMaxAgeSeconds } from './auth-cookie';

// فحص كوكي الجلسة auth-token:
// - SameSite=Lax (لا مسار يعتمد على None: كل الطلبات من نفس الأصل، ولا iframes،
//   وscreen-token/exchange لا يقرأ auth-token وله كوكي مستقل Strict).
// - Secure مشروط بأن الاتصال HTTPS فعلياً (مباشر أو عبر بروكسي موثوق).
// - مدد الجلسة كما هي: موظف 30 يوماً (2592000)، مدير/غيره 24 ساعة (86400).
// التشغيل: npx tsx lib/auth-cookie.test.ts

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${error instanceof Error ? error.message : String(error)}`);
  }
}

const headersOf = (proto: string | null) => ({
  get: (name: string) => (name.toLowerCase() === 'x-forwarded-proto' ? proto : null),
});

console.log('\nفحص كوكي الجلسة');

test('SameSite=Lax وHttpOnly وPath=/ في كل الحالات', () => {
  for (const opts of [authCookieOptions(true, 100), authCookieOptions(false, 100)]) {
    assert.equal(opts.sameSite, 'lax');
    assert.equal(opts.httpOnly, true);
    assert.equal(opts.path, '/');
  }
});

test('Secure فقط عند HTTPS', () => {
  assert.equal(authCookieOptions(true, 100).secure, true);
  assert.equal(authCookieOptions(false, 100).secure, false);
});

test('كشف HTTPS من الرابط ومن رأس البروكسي الموثوق', () => {
  assert.equal(isHttpsRequest(headersOf(null), 'http://localhost:3100/'), false);
  assert.equal(isHttpsRequest(headersOf(null), 'https://example.com/'), true);
  assert.equal(isHttpsRequest(headersOf('https'), 'http://localhost:3100/'), true);
  assert.equal(isHttpsRequest(headersOf('http'), 'https://example.com/'), true);
});

test('مدد الجلسة لم تتغير: موظف 30 يوماً ومدير 24 ساعة', () => {
  assert.equal(sessionMaxAgeSeconds('EMPLOYEE'), 60 * 60 * 24 * 30);
  assert.equal(sessionMaxAgeSeconds('employee'), 60 * 60 * 24 * 30);
  assert.equal(sessionMaxAgeSeconds('ADMIN'), 60 * 60 * 24);
  assert.equal(sessionMaxAgeSeconds(undefined), 60 * 60 * 24);
});

test('مسارات الدخول والخروج تستخدم الدالة الموحدة بلا None', () => {
  const root = path.resolve(process.cwd());
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
  for (const rel of ['app/api/auth/login/route.ts', 'app/api/auth/me/route.ts', 'app/api/auth/logout/route.ts']) {
    const src = read(rel);
    assert.ok(src.includes('authCookieOptions'), `${rel} لا يستخدم authCookieOptions`);
    assert.ok(!src.includes("sameSite: 'none'"), `${rel} ما زال يضبط sameSite none`);
  }
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
