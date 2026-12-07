import assert from 'node:assert/strict';
import { countWorkdaysInclusive, parseLocalDateInput } from './leave-days';
import { formatDateKey } from './nabd/exceptional-day';

// اختبارات عدّ أيام العمل وتحليل التاريخ المحلي — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/leave-days.test.ts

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

console.log('\nاختبارات أيام عمل الإجازة (lib/leave-days)');

test('عدّ أيام العمل يستثني الجمعة والسبت', () => {
  // 2027-01-08 جمعة، 09 سبت، 10 أحد
  assert.equal(countWorkdaysInclusive(new Date(2027, 0, 8), new Date(2027, 0, 10)), 1);
  assert.equal(countWorkdaysInclusive(new Date(2027, 0, 9), new Date(2027, 0, 9)), 0);
  assert.equal(countWorkdaysInclusive(new Date(2027, 0, 8), new Date(2027, 0, 8)), 0);
  assert.equal(countWorkdaysInclusive(new Date(2027, 0, 10), new Date(2027, 0, 10)), 1);
  // أسبوع أحد-خميس كامل = 5
  assert.equal(countWorkdaysInclusive(new Date(2027, 0, 10), new Date(2027, 0, 14)), 5);
  // شهر كامل عبر عطلتين
  assert.equal(countWorkdaysInclusive(new Date(2027, 0, 1), new Date(2027, 0, 31)), 21);
  // نهاية قبل بداية = 0
  assert.equal(countWorkdaysInclusive(new Date(2027, 0, 10), new Date(2027, 0, 8)), 0);
});

test('تحليل تاريخ YYYY-MM-DD محلي بلا انزياح يوم', () => {
  const parsed = parseLocalDateInput('2026-12-08');
  assert.ok(parsed !== null);
  assert.equal(formatDateKey(parsed as Date), '2026-12-08');
  assert.equal((parsed as Date).getHours(), 0);
  assert.equal(parseLocalDateInput('2026-13-40'), null);
  assert.equal(parseLocalDateInput('not-a-date'), null);
  assert.equal(parseLocalDateInput(42), null);
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
