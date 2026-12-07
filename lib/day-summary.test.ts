import assert from 'node:assert/strict';
import { computeAttendanceRatePercent, decideScanType, isLateExempt } from './day-summary';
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

test('isLateExempt: السقف شامل — عند السقف معفى وبعده متأخر', () => {
  const base = { status: 'LATE', exceptionalDay: true, exemptUntilMinutes: 600 };
  assert.equal(isLateExempt({ ...base, arrivalMinutes: 599 }), true);
  assert.equal(isLateExempt({ ...base, arrivalMinutes: 600 }), true);
  assert.equal(isLateExempt({ ...base, arrivalMinutes: 600 + 1 / 60 }), false);
  assert.equal(isLateExempt({ ...base, arrivalMinutes: 13 * 60 }), false);
});

test('isLateExempt: بلا سقف (null) كل المتأخرين معفين في اليوم المعتمد فقط', () => {
  assert.equal(
    isLateExempt({ status: 'LATE', arrivalMinutes: 13 * 60, exceptionalDay: true, exemptUntilMinutes: null }),
    true
  );
  assert.equal(
    isLateExempt({ status: 'LATE', arrivalMinutes: 570, exceptionalDay: false, exemptUntilMinutes: null }),
    false
  );
  assert.equal(
    isLateExempt({ status: 'ON_TIME', arrivalMinutes: 540, exceptionalDay: true, exemptUntilMinutes: null }),
    false
  );
});

test('computeAttendanceRatePercent: (دخول + خروج بلا دخول) ÷ (نشطون − مجازون)', () => {
  // حاضرون فعلياً اليوم: دخول وخروج-بلا-دخول معاً في البسط
  assert.equal(
    computeAttendanceRatePercent({ checkIns: 2, outWithoutIn: 3, activeEmployees: 26, onLeave: 0 }),
    19 // 5/26 = 19.23% → 19
  );
  assert.equal(
    computeAttendanceRatePercent({ checkIns: 0, outWithoutIn: 5, activeEmployees: 10, onLeave: 0 }),
    50
  );
  // المجازون خارج المقام
  assert.equal(
    computeAttendanceRatePercent({ checkIns: 10, outWithoutIn: 0, activeEmployees: 20, onLeave: 10 }),
    100
  );
  assert.equal(
    computeAttendanceRatePercent({ checkIns: 3, outWithoutIn: 0, activeEmployees: 20, onLeave: 5 }),
    20 // 3/15
  );
});

test('computeAttendanceRatePercent: مقام صفري أو سالب = 0 بلا انقسام على صفر', () => {
  assert.equal(
    computeAttendanceRatePercent({ checkIns: 0, outWithoutIn: 0, activeEmployees: 0, onLeave: 0 }),
    0
  );
  assert.equal(
    computeAttendanceRatePercent({ checkIns: 1, outWithoutIn: 0, activeEmployees: 5, onLeave: 5 }),
    0
  );
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
