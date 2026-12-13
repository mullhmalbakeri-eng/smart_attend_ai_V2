import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

// فحص أن صفحة مسح الموظف تستخدم الكاميرا فقط بواجهة عربية كاملة:
// - لا واجهة Html5QrcodeScanner الجاهزة (نصوصها الإنجليزية ثابتة في المكتبة،
//   وتشمل افتراضياً مسار مسح صورة من ملف مع حقل رفع مخفي).
// - التشغيل عبر محرك الكاميرا الأساسي Html5Qrcode.
// - لا نصوص ماسح إنجليزية في مصدر الصفحة.
// التشغيل: npx tsx lib/scan-camera-only.test.ts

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

const root = path.resolve(process.cwd());
const scanPage = fs.readFileSync(path.join(root, 'app/dashboard/scan/page.tsx'), 'utf8');

console.log('\nفحص كاميرا صفحة المسح فقط بواجهة عربية');

test('لا تُستخدم واجهة الماسح الجاهزة Html5QrcodeScanner', () => {
  assert.ok(!scanPage.includes('Html5QrcodeScanner'), 'الصفحة ما زالت تستخدم Html5QrcodeScanner ذات مسار الملف الافتراضي');
});

test('المسح عبر محرك الكاميرا الأساسي Html5Qrcode', () => {
  assert.ok(scanPage.includes('new Html5Qrcode("reader")'), 'غياب إنشاء Html5Qrcode الأساسي');
  assert.ok(scanPage.includes('.start('), 'غياب بدء الكاميرا عبر .start()');
});

test('لا توجد نصوص ماسح إنجليزية في الصفحة', () => {
  for (const en of ['Request Camera Permissions', 'Scan an Image File', 'Choose Image', 'Scanning error']) {
    assert.ok(!scanPage.includes(en), `النص الإنجليزي ما زال موجوداً: ${en}`);
  }
});

test('رسالة تعذّر فتح الكاميرا عربية للمستخدم', () => {
  assert.ok(scanPage.includes('تعذّر فتح الكاميرا'), 'غياب رسالة فتح الكاميرا العربية');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
