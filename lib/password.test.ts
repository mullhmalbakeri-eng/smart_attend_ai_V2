import assert from 'node:assert/strict';
import { passwordPolicyError, MIN_PASSWORD_LENGTH } from './password';

// اختبارات سياسة كلمة المرور — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/password.test.ts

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

test('الحد الأدنى 8', () => {
  assert.equal(MIN_PASSWORD_LENGTH, 8);
});

test('أقل من 8 مرفوض', () => {
  assert.ok(passwordPolicyError('1234567') !== null);
  assert.ok(passwordPolicyError('123') !== null);
  assert.ok(passwordPolicyError('123456') !== null);
});

test('8 أحرف فأكثر مقبول', () => {
  assert.equal(passwordPolicyError('12345678'), null);
  assert.equal(passwordPolicyError('Repro@12345'), null);
});

test('الغياب/غير النصي مرفوض', () => {
  assert.ok(passwordPolicyError(undefined) !== null);
  assert.ok(passwordPolicyError(null) !== null);
  assert.ok(passwordPolicyError('') !== null);
  assert.ok(passwordPolicyError(12345678) !== null);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
