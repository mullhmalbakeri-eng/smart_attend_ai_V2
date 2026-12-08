import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolveCorrectionListScope } from './correction-eligibility';

// اختبار نطاق قائمة التصحيحات: العرض الشخصي (صفحة المسح) للجميع،
// وقائمة المراجعة الشاملة للمدير فقط وبطلب صريح. التشغيل: npx tsx lib/correction-scope.test.ts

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

console.log('\nاختبارات نطاق قائمة التصحيحات');

test('المدير بلا scope صريح = شخصي (طلباته هو فقط)', () => {
  assert.equal(resolveCorrectionListScope(true, null), 'PERSONAL');
  assert.equal(resolveCorrectionListScope(true, undefined), 'PERSONAL');
  assert.equal(resolveCorrectionListScope(true, 'personal'), 'PERSONAL');
  assert.equal(resolveCorrectionListScope(true, 'bogus'), 'PERSONAL');
});

test('المدير مع scope=review صراحة = مراجعة شاملة', () => {
  assert.equal(resolveCorrectionListScope(true, 'review'), 'REVIEW');
});

test('الموظف لا يحصل على الشامل حتى مع scope=review', () => {
  assert.equal(resolveCorrectionListScope(false, 'review'), 'PERSONAL');
  assert.equal(resolveCorrectionListScope(false, null), 'PERSONAL');
});

test('المسار يطبق النطاق في التصفية والإثراء، والتقارير تطلب الشامل صراحة', () => {
  const root = path.resolve(process.cwd());
  const route = fs.readFileSync(path.join(root, 'app/api/attendance/corrections/route.ts'), 'utf8');
  assert.ok(route.includes("effectiveScope === 'REVIEW' ? {} : { employeeId: session.id }"));
  assert.ok(route.includes("effectiveScope === 'REVIEW' && withTimes.length > 0"));
  const reports = fs.readFileSync(path.join(root, 'app/dashboard/reports/page.tsx'), 'utf8');
  assert.ok(reports.includes('/api/attendance/corrections?scope=review'));
  const scan = fs.readFileSync(path.join(root, 'app/dashboard/scan/page.tsx'), 'utf8');
  assert.ok(!scan.includes('scope=review'), 'صفحة المسح الشخصية لا تطلب نطاق المراجعة');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
