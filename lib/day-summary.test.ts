import assert from 'node:assert/strict';
import { computeAttendanceRatePercent, decideScanWindow, isLateExempt } from './day-summary';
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

const SETTINGS: AttendanceSettings = {
  workStartTime: '09:00',
  workEndTime: '17:00',
  gracePeriodMinutes: 15,
  checkInOpensMinutesBefore: 60,
  checkOutClosesMinutesAfter: 240,
  allowEarlyLeave: true,
};
const at = (h: number, m = 0, s = 0) => new Date(2026, 11, 7, h, m, s);

console.log('\nاختبارات قرار نوع المسح (lib/day-summary)');

const decide = (
  now: Date,
  over: Partial<Parameters<typeof decideScanWindow>[0]> = {}
) => decideScanWindow({ now, settings: SETTINGS, firstInToday: null, hasOutToday: false, ...over });

test('نافذة الدخول: عند الفتح تماماً مسموح وقبله مرفوض (09:00 − 60 = 08:00)', () => {
  assert.equal(decide(at(7, 59, 59)).kind, 'REJECTED');
  const early = decide(at(7, 59, 59));
  assert.ok(early.kind === 'REJECTED' && early.reason === 'TOO_EARLY_CHECKIN');
  assert.ok(early.kind === 'REJECTED' && early.message.includes('08:00'));
  assert.equal(decide(at(8, 0, 0)).kind, 'IN');
  assert.equal(decide(at(9, 30)).kind, 'IN');
});

test('نافذة الدخول: عند نهاية الدوام تماماً مرفوض (لا خروج بلا دخول بعدها)', () => {
  assert.equal(decide(at(16, 59, 59)).kind, 'IN');
  const closed = decide(at(17, 0, 0));
  assert.ok(closed.kind === 'REJECTED' && closed.reason === 'CHECKIN_CLOSED');
  assert.ok(closed.kind === 'REJECTED' && closed.message.includes('17:00'));
  assert.equal(decide(at(23, 59)).kind, 'REJECTED');
});

test('نوافذ مخصصة تحترم قيمها (14:00−22:00 بنافذتين افتراضيتين)', () => {
  const evening: AttendanceSettings = { ...SETTINGS, workStartTime: '14:00', workEndTime: '22:00' };
  assert.equal(decide(at(12, 59, 59), { settings: evening }).kind, 'REJECTED');
  assert.equal(decide(at(13, 0, 0), { settings: evening }).kind, 'IN');
  assert.equal(decide(at(21, 59, 59), { settings: evening }).kind, 'IN');
  assert.equal(decide(at(22, 0, 0), { settings: evening }).kind, 'REJECTED');
});

test('الخروج: لا خروج قبل 30 دقيقة من الدخول، وعندها تماماً مسموح', () => {
  const firstIn = at(9, 0, 0);
  const soon = decide(at(9, 29, 59), { firstInToday: firstIn, confirmEarlyLeave: true });
  assert.ok(soon.kind === 'REJECTED' && soon.reason === 'TOO_SOON_AFTER_CHECKIN');
  assert.ok(soon.kind === 'REJECTED' && soon.message.includes('09:30'));
  assert.equal(decide(at(9, 30, 0), { firstInToday: firstIn, confirmEarlyLeave: true }).kind, 'OUT');
});

test('الخروج المبكر: بلا تأكيد مرفوض بطلب تأكيد، ومعه مسموح، وبلا سماح مرفوض دائماً', () => {
  const firstIn = at(9, 0, 0);
  const needConfirm = decide(at(16, 59, 59), { firstInToday: firstIn });
  assert.ok(
    needConfirm.kind === 'REJECTED' &&
      needConfirm.reason === 'EARLY_LEAVE_CONFIRMATION_REQUIRED' &&
      needConfirm.requiresConfirmation === true
  );
  assert.ok(needConfirm.kind === 'REJECTED' && needConfirm.message.includes('17:00'));
  assert.equal(decide(at(16, 59, 59), { firstInToday: firstIn, confirmEarlyLeave: true }).kind, 'OUT');

  const denied = { ...SETTINGS, allowEarlyLeave: false };
  const notAllowed = decide(at(16, 0), { settings: denied, firstInToday: firstIn, confirmEarlyLeave: true });
  assert.ok(notAllowed.kind === 'REJECTED' && notAllowed.reason === 'EARLY_LEAVE_NOT_ALLOWED');
});

test('الخروج: عند نهاية الدوام تماماً مسموح بلا تأكيد، وعند إغلاق النافذة تماماً مسموح وبعده مرفوض', () => {
  const firstIn = at(9, 0, 0);
  assert.equal(decide(at(17, 0, 0), { firstInToday: firstIn }).kind, 'OUT');
  assert.equal(decide(at(21, 0, 0), { firstInToday: firstIn }).kind, 'OUT'); // 17:00 + 240
  const closed = decide(at(21, 0, 1), { firstInToday: firstIn });
  assert.ok(closed.kind === 'REJECTED' && closed.reason === 'CHECKOUT_WINDOW_CLOSED');
  assert.ok(closed.kind === 'REJECTED' && closed.message.includes('21:00'));
});

test('له خروج اليوم أصلاً: مرفوض مكتمل', () => {
  const done = decide(at(18, 0), { firstInToday: at(9, 0), hasOutToday: true });
  assert.ok(done.kind === 'REJECTED' && done.reason === 'ALREADY_COMPLETED');
  const legacyOutOnly = decide(at(18, 0), { firstInToday: null, hasOutToday: true });
  assert.ok(legacyOutOnly.kind === 'REJECTED' && legacyOutOnly.reason === 'ALREADY_COMPLETED');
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
