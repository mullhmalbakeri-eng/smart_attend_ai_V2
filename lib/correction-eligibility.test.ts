import assert from 'node:assert/strict';
import {
  evaluateCorrectionEligibility,
  isCorrectionReasonCategory,
  type CorrectionEligibilityInput,
} from './correction-eligibility';

// اختبارات سياسة أهلية تصحيح الحضور النقية — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/correction-eligibility.test.ts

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

const at = (h: number, m = 0, s = 0) => new Date(2026, 11, 7, h, m, s);
const NOW = at(12, 0);

// أساس صالح افتراضياً: أمس؟ لا — اليوم نفسه 2026-12-07 الساعة 12:00، دخول متأخر 09:20 بلا خروج
function base(over: Partial<CorrectionEligibilityInput> = {}): CorrectionEligibilityInput {
  return {
    now: NOW,
    dateKey: '2026-12-07',
    todayKey: '2026-12-07',
    firstIn: at(9, 20),
    lastOut: null,
    resultingIn: at(9, 20),
    resultingOut: null,
    inRequested: at(9, 20),
    outRequested: null,
    isWeekend: false,
    isOnLeave: false,
    hasAnyRecords: true,
    pendingOtherCount: 0,
    approvedExists: false,
    rejectedCount: 0,
    monthlyCount: 0,
    workStartMinutes: 9 * 60,
    graceMinutes: 15,
    workEndMinutes: 17 * 60,
    checkInOpensMinutesBefore: 60,
    checkOutClosesMinutesAfter: 240,
    monthlyLimit: 3,
    deadlineDays: 3,
    ...over,
  };
}

function reason(input: CorrectionEligibilityInput): string {
  const result = evaluateCorrectionEligibility(input);
  assert.ok(!result.eligible, 'متوقع غير مؤهل');
  return result.reason;
}

console.log('\nاختبارات أهلية تصحيح الحضور');

test('يوم متأخر بلا خروج بعد الدوام مؤهل', () => {
  assert.equal(evaluateCorrectionEligibility(base()).eligible, true);
});

test('بلا مشكلة (دخول في الوقت وخروج موجود) غير مؤهل', () => {
  assert.equal(
    reason(base({ firstIn: at(9, 0), lastOut: at(17, 5), resultingIn: at(9, 0), resultingOut: at(17, 5), inRequested: at(9, 0) })),
    'NO_PROBLEM'
  );
});

test('بلا دخول مؤهل (مشكلة) ما لم يكن يوم راحة بلا سجلات', () => {
  assert.equal(evaluateCorrectionEligibility(base({ firstIn: null, resultingIn: at(9, 0), inRequested: at(9, 0) })).eligible, true);
  assert.equal(
    reason(base({ firstIn: null, resultingIn: at(9, 0), inRequested: at(9, 0), isWeekend: true, hasAnyRecords: false })),
    'REST_DAY_NO_RECORDS'
  );
  assert.equal(
    reason(base({ firstIn: null, resultingIn: at(9, 0), inRequested: at(9, 0), isOnLeave: true, hasAnyRecords: false })),
    'REST_DAY_NO_RECORDS'
  );
});

test('يوم عطلة مع سجل متأخر مؤهل', () => {
  assert.equal(evaluateCorrectionEligibility(base({ isWeekend: true })).eligible, true);
});

test('المهلة: اليوم −3 مؤهل و−4 مرفوض، والمستقبل مرفوض', () => {
  assert.equal(evaluateCorrectionEligibility(base({ dateKey: '2026-12-04', todayKey: '2026-12-07', firstIn: at(9, 20) })).eligible, true);
  assert.equal(reason(base({ dateKey: '2026-12-03', todayKey: '2026-12-07' })), 'DEADLINE_EXCEEDED');
  assert.equal(reason(base({ dateKey: '2026-12-08', todayKey: '2026-12-07' })), 'DEADLINE_EXCEEDED');
});

test('معلق أو معتمد قائم يمنع، ورفض واحد يسمح بإعادة واحدة ورفضان يمنعان', () => {
  assert.equal(reason(base({ pendingOtherCount: 1 })), 'ALREADY_HAS_REQUEST');
  assert.equal(reason(base({ approvedExists: true })), 'ALREADY_HAS_REQUEST');
  assert.equal(evaluateCorrectionEligibility(base({ rejectedCount: 1 })).eligible, true);
  assert.equal(reason(base({ rejectedCount: 2 })), 'RETRY_USED');
});

test('الحد الشهري: أقل من الحد مؤهل وعنده مرفوض', () => {
  assert.equal(evaluateCorrectionEligibility(base({ monthlyCount: 2 })).eligible, true);
  assert.equal(reason(base({ monthlyCount: 3 })), 'MONTHLY_LIMIT_REACHED');
  assert.equal(reason(base({ monthlyCount: 4 })), 'MONTHLY_LIMIT_REACHED');
});

test('وقت مستقبلي مرفوض مع ذكر الوقت', () => {
  const r = evaluateCorrectionEligibility(base({ inRequested: at(12, 30), resultingIn: at(12, 30) }));
  assert.ok(!r.eligible && r.reason === 'FUTURE_TIME' && r.message.includes('12:30'));
});

test('نافذة الدخول بالحدود: 08:00 مسموح، قبلها مرفوض، وعند 17:00 مرفوض', () => {
  // الآن 23:00 حتى لا تتداخل قاعدة المستقبل مع حدود النافذة نفسها
  const late = { now: at(23, 0) };
  assert.equal(evaluateCorrectionEligibility(base({ ...late, inRequested: at(8, 0), resultingIn: at(8, 0) })).eligible, true);
  assert.equal(reason(base({ ...late, inRequested: at(7, 59), resultingIn: at(7, 59) })), 'TOO_EARLY_CHECKIN');
  assert.equal(reason(base({ ...late, inRequested: at(17, 0), resultingIn: at(17, 0), resultingOut: null })), 'CHECKIN_CLOSED');
});

test('نافذة الخروج بالحدود: عند 21:00 مسموح وبعدها مرفوض', () => {
  const outInput = (out: Date) => base({ now: at(23, 0), outRequested: out, resultingOut: out, inRequested: null, resultingIn: at(9, 20) });
  assert.equal(evaluateCorrectionEligibility(outInput(at(21, 0))).eligible, true);
  assert.equal(reason(outInput(at(21, 1))), 'CHECKOUT_WINDOW_CLOSED');
});

test('خروج قبل دخول الناتج مرفوض مع ذكر الوقتين، وخروج بعد أقل من 30 دقيقة مرفوض', () => {
  const before = evaluateCorrectionEligibility(
    base({ inRequested: at(9, 20), outRequested: at(9, 0), resultingIn: at(9, 20), resultingOut: at(9, 0) })
  );
  assert.ok(!before.eligible && before.reason === 'OUT_BEFORE_IN');
  assert.ok(!before.eligible && before.message.includes('09:00') && before.message.includes('09:20'));
  assert.equal(
    reason(base({ inRequested: at(9, 0), outRequested: at(9, 29), resultingIn: at(9, 0), resultingOut: at(9, 29) })),
    'TOO_SOON_AFTER_CHECKIN'
  );
  assert.equal(
    evaluateCorrectionEligibility(
      base({ inRequested: at(9, 0), outRequested: at(9, 30), resultingIn: at(9, 0), resultingOut: at(9, 30) })
    ).eligible,
    true
  );
});

test('خروج بلا أي دخول ناتج مرفوض', () => {
  assert.equal(
    reason(
      base({ now: at(23, 0), firstIn: null, resultingIn: null, inRequested: null, outRequested: at(17, 0), resultingOut: at(17, 0), hasAnyRecords: false })
    ),
    'OUT_BEFORE_IN'
  );
});

test('فئات الأسباب المقيدة', () => {
  assert.equal(isCorrectionReasonCategory('FORGOT_SCAN'), true);
  assert.equal(isCorrectionReasonCategory('SCREEN_OR_NETWORK_FAILURE'), true);
  assert.equal(isCorrectionReasonCategory('EXTERNAL_TASK'), true);
  assert.equal(isCorrectionReasonCategory('OTHER'), true);
  assert.equal(isCorrectionReasonCategory('FREE_TEXT'), false);
  assert.equal(isCorrectionReasonCategory(''), false);
  assert.equal(isCorrectionReasonCategory(null), false);
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
