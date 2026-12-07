import assert from 'node:assert/strict';
import { decideScanType } from './day-summary';
import type { AttendanceSettings } from './attendance-logic';

// اختبارات قرار نوع المسح النقي — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/day-summary.test.ts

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

const SETTINGS: AttendanceSettings = { workStartTime: '09:00', workEndTime: '17:00', gracePeriodMinutes: 15 };
const at = (h: number, m = 0, s = 0) => new Date(2026, 11, 7, h, m, s);

console.log('\nاختبارات قرار نوع المسح (lib/day-summary)');

test('قبل نهاية الدوام وبلا سجل: دخول', () => {
  assert.equal(decideScanType(at(8, 0), SETTINGS, false, false), 'IN');
  assert.equal(decideScanType(at(9, 30), SETTINGS, false, false), 'IN');
  assert.equal(decideScanType(at(16, 59), SETTINGS, false, false), 'IN');
});

test('عند نهاية الدوام وبعدها وبلا سجل: خروج (بلا تسجيل دخول)', () => {
  assert.equal(decideScanType(at(17, 0), SETTINGS, false, false), 'OUT');
  assert.equal(decideScanType(at(18, 30), SETTINGS, false, false), 'OUT');
  assert.equal(decideScanType(at(23, 59), SETTINGS, false, false), 'OUT');
});

test('له دخول اليوم: المسح التالي خروج مهما كان الوقت', () => {
  assert.equal(decideScanType(at(10, 0), SETTINGS, true, false), 'OUT');
  assert.equal(decideScanType(at(17, 30), SETTINGS, true, false), 'OUT');
});

test('له خروج اليوم أصلاً: مكتمل', () => {
  assert.equal(decideScanType(at(18, 0), SETTINGS, true, true), 'COMPLETED');
  assert.equal(decideScanType(at(18, 0), SETTINGS, false, true), 'COMPLETED');
});

test('نهاية دوام مخصصة من الإعدادات تحترم قيمتها', () => {
  const evening: AttendanceSettings = { workStartTime: '14:00', workEndTime: '22:00', gracePeriodMinutes: 10 };
  assert.equal(decideScanType(at(21, 59), evening, false, false), 'IN');
  assert.equal(decideScanType(at(22, 0), evening, false, false), 'OUT');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
