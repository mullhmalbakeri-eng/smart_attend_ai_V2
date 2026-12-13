import assert from 'node:assert/strict';
import {
  COMMON_PASSWORDS,
  MIN_PASSWORD_LENGTH,
  PASSWORD_POLICY_HINT,
  passwordPolicyError,
} from './password';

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

test('أقل من 8 مرفوض برسالة عربية واضحة', () => {
  const error = passwordPolicyError('1234567');
  assert.equal(error, 'كلمة المرور يجب ألا تقل عن 8 أحرف');
  assert.ok(passwordPolicyError('123') !== null);
  assert.ok(passwordPolicyError('123456') !== null);
});

test('8 أحرف فأكثر مقبول إذا لم تكن شائعة', () => {
  assert.equal(passwordPolicyError('Repro@12345'), null);
  assert.equal(passwordPolicyError('A7!kLm92'), null);
  assert.equal(passwordPolicyError('StrongPass!9'), null);
});

test('الكلمات الشائعة مرفوضة خادمياً', () => {
  for (const common of ['12345678', 'password', '11111111']) {
    assert.ok(COMMON_PASSWORDS.includes(common as (typeof COMMON_PASSWORDS)[number]));
    assert.equal(
      passwordPolicyError(common),
      'كلمة المرور شائعة جداً وغير آمنة، اختر كلمة مرور أقوى',
      `${common} يجب أن تُرفض`
    );
  }
  // المقارنة لا تتأثر بحالة الأحرف أو المسافات الطرفية
  assert.ok(passwordPolicyError('Password') !== null);
  assert.ok(passwordPolicyError(' 12345678 ') !== null);
});

test('نص الإرشاد يذكر الحد الأدنى دائماً', () => {
  assert.ok(PASSWORD_POLICY_HINT.includes(String(MIN_PASSWORD_LENGTH)));
});

test('الغياب/غير النصي مرفوض', () => {
  assert.ok(passwordPolicyError(undefined) !== null);
  assert.ok(passwordPolicyError(null) !== null);
  assert.ok(passwordPolicyError('') !== null);
  assert.ok(passwordPolicyError(12345678) !== null);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
