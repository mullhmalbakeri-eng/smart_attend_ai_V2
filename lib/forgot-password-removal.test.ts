import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL - ${name}:`, err);
  }
}

test('fake forgot-password API route is deleted', () => {
  assert.ok(!existsSync(join(process.cwd(), 'app/api/auth/forgot-password/route.ts')));
  assert.ok(!existsSync(join(process.cwd(), 'app/api/auth/forgot-password')));
});

test('proxy no longer whitelists forgot-password API', () => {
  const proxy = readFileSync(join(process.cwd(), 'proxy.ts'), 'utf8');
  assert.ok(!proxy.includes("'/api/auth/forgot-password'"));
});

test('page says review system admin and contains no fake reset form/fetch', () => {
  const page = readFileSync(join(process.cwd(), 'app/forgot-password/page.tsx'), 'utf8');
  assert.ok(page.includes('راجع مدير النظام'));
  assert.ok(!page.includes('<form'));
  assert.ok(!page.includes('fetch('));
  assert.ok(!page.includes('تم الإرسال'));
  assert.ok(!page.includes('إرسال رابط إعادة التعيين'));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
