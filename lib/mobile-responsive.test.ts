import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

// فحص إصلاحات الموبايل (390): التفاف أزرار التقارير، QR مرن بسقف 450 في المراقبة
// وشاشة العرض، حاويات تمرير أفقي صريحة لجدولي المستخدمين والأقسام.
// التشغيل: npx tsx lib/mobile-responsive.test.ts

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
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const reports = read('app/dashboard/reports/page.tsx');
const scanner = read('components/DynamicScanner.tsx');
const usersTable = read('app/dashboard/components/UsersTable.tsx');
const departments = read('app/dashboard/departments/page.tsx');

console.log('\nفحص تجاوبات الموبايل');

test('صف أزرار التقارير يلتف على الشاشات الضيقة', () => {
  assert.ok(reports.includes('flex flex-wrap items-center justify-between'), 'صف الترويسة بلا flex-wrap');
  assert.ok(reports.includes('flex flex-wrap items-center gap-3'), 'صف عناصر التحكم بلا flex-wrap');
});

test('QR المراقبة وشاشة العرض مرن بسقف 450 بلا خطأ 450x', () => {
  assert.ok(!scanner.includes('max-w-[450x]'), 'خطأ الطباعة 450x ما زال موجوداً');
  const responsiveQr = scanner.split("maxWidth: 450").length - 1;
  assert.ok(responsiveQr >= 2, `QR المرن غير مطبق في النسختين (وجد ${responsiveQr})`);
  assert.ok(scanner.includes('max-w-[450px]'), 'غياب سقف 450px على الحاوية');
});

test('جدول المستخدمين داخل حاوية تمرير أفقي بعرض أدنى', () => {
  assert.ok(usersTable.includes('w-full max-w-full overflow-x-auto'), 'حاوية جدول المستخدمين بلا حدود تمرير صريحة');
  assert.ok(usersTable.includes('min-w-[720px]'), 'جدول المستخدمين بلا عرض أدنى');
});

test('جدول الأقسام داخل حاوية تمرير أفقي بعرض أدنى', () => {
  assert.ok(departments.includes('overflow-x-auto'), 'غلاف جدول الأقسام بلا overflow-x-auto');
  assert.ok(departments.includes('min-w-[560px]'), 'جدول الأقسام بلا عرض أدنى');
});

test('شاشة العرض بحشوة موبايل أصغر', () => {
  assert.ok(scanner.includes('p-4 sm:p-8'), 'حاوية شاشة العرض بلا حشوة موبايل');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
