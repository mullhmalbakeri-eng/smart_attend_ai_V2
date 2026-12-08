import assert from 'node:assert/strict';
import {
  ALLOWED_UPLOAD_FORMATS_BY_MIME_TYPE,
  MAX_UPLOAD_FILE_SIZE_BYTES,
  generateSafeUploadFilename,
  uploadContentTypeError,
  uploadMimeTypeError,
  uploadSizeError,
} from './upload-validation';

// اختبارات تحقق الرفع — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/upload-validation.test.ts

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

test('الحجم حتى 5MB مقبول وما فوقه مرفوض', () => {
  assert.equal(uploadSizeError(MAX_UPLOAD_FILE_SIZE_BYTES), null);
  assert.ok(uploadSizeError(MAX_UPLOAD_FILE_SIZE_BYTES + 1) !== null);
  assert.ok(uploadSizeError(6 * 1024 * 1024) !== null);
});

test('الأنواع المسموحة الأربعة فقط', () => {
  for (const mime of ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
    assert.equal(uploadMimeTypeError(mime), null);
  }
  assert.ok(uploadMimeTypeError('text/html') !== null);
  assert.ok(uploadMimeTypeError('image/svg+xml') !== null);
  assert.ok(uploadMimeTypeError('') !== null);
});

test('النوع الحقيقي يطابق المعلن', () => {
  for (const [mime, format] of Object.entries(ALLOWED_UPLOAD_FORMATS_BY_MIME_TYPE)) {
    assert.equal(uploadContentTypeError(mime, format), null);
    assert.ok(uploadContentTypeError(mime, 'other') !== null);
  }
  assert.ok(uploadContentTypeError('image/png', undefined) !== null);
  assert.ok(uploadContentTypeError('image/png', 'jpeg') !== null);
});

test('اسم الملف يولّده الخادم ولا يحوي أي إدخال مستخدم', () => {
  const name = generateSafeUploadFilename();
  assert.ok(/^[0-9a-f-]{36}\.webp$/.test(name), name);
  assert.ok(!name.includes('..'));
  assert.ok(!name.includes('/'));
  assert.ok(!name.includes('\\'));
  const other = generateSafeUploadFilename();
  assert.notEqual(name, other);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
