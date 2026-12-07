import assert from 'node:assert/strict';
import {
  NABD_CONSTANTS,
  buildNabdMessage,
  computeMinSample,
  evaluateDay,
  formatArabicDay,
  formatDateKey,
  isWeekend,
  mad,
  median,
  suggestExemptCap,
  type DaySample,
} from './exceptional-day';

// اختبارات الدالة النقية evaluateDay ببيانات مصطنعة — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/nabd/exceptional-day.test.ts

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

function sample(date: string, scannedCount: number, lateCount: number): DaySample {
  return { date, scannedCount, lateCount };
}

/** أيام عمل سابقة بنسب منتظمة منخفضة (عادي جداً) */
function calmHistory(days: number, ratio = 0.08): number[] {
  return Array.from({ length: days }, () => ratio);
}

// يوم عمل غير عطلة: نستخدم الثلاثاء مثلاً
const NORMAL_DAY = '2026-11-10'; // الثلاثاء
const FRIDAY = '2026-11-13';

console.log('\nنبض — اختبارات الدالة النقية');

test('median: زوجي وفردي وفارغ', () => {
  assert.equal(median([1, 2, 3]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), 0);
});

test('mad: الانحراف المطلق الوسيطي', () => {
  assert.equal(mad([1, 1, 1, 1]), 0);
  assert.equal(mad([1, 2, 3]), 1); // الوسيط 2، الانحرافات 1,0,1 → وسيطها 1
  assert.equal(mad([]), 0);
});

test('computeMinSample: max(5, 30% من النشطين)', () => {
  assert.equal(computeMinSample(0), 5);
  assert.equal(computeMinSample(10), 5); // 30% = 3 → الحد الأدنى 5
  assert.equal(computeMinSample(20), 6); // 30% = 6
  assert.equal(computeMinSample(40), 12);
});

test('يوم عادي: نسبة منخفضة لا تُقترح', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 20, 2), {
    activeEmployees: 25,
    historyRatios: calmHistory(20),
  });
  assert.equal(evaluation.suggest, false);
  assert.equal(evaluation.rule, 'HISTORY');
  assert.equal(evaluation.sampleOk, true);
  assert.ok(evaluation.threshold >= NABD_CONSTANTS.HISTORY_FLOOR);
});

test('يوم 45% تأخير مع تاريخ كافٍ يُقترح', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 20, 9), {
    activeEmployees: 25,
    historyRatios: calmHistory(20),
  });
  assert.equal(evaluation.suggest, true);
  assert.equal(evaluation.lateRatio, 0.45);
  assert.equal(evaluation.rule, 'HISTORY');
});

test('تاريخ 30 يوماً حول 10% ± 3 ويوم 44% (25 ممسوحاً، 11 متأخراً) يُقترح', () => {
  // 30 يوم عمل بنسب حول 0.10 ± 0.03 (0.07 … 0.13)
  const history = Array.from({ length: 30 }, (_, i) => 0.10 + ((i % 7) - 3) * 0.01);
  const evaluation = evaluateDay(sample(NORMAL_DAY, 25, 11), {
    activeEmployees: 25,
    historyRatios: history,
  });
  assert.equal(evaluation.scannedCount, 25);
  assert.equal(evaluation.lateCount, 11);
  assert.equal(evaluation.lateRatio, 0.44);
  assert.equal(evaluation.historyWorkdays, 30);
  assert.equal(evaluation.rule, 'HISTORY');
  assert.equal(evaluation.suggest, true);
});

test('العتبة الديناميكية لا تقل عن الأرضية 0.30', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 20, 10), {
    activeEmployees: 25,
    historyRatios: calmHistory(30, 0.05), // وسيط 0.05 وMAD 0
  });
  assert.equal(evaluation.threshold, NABD_CONSTANTS.HISTORY_FLOOR);
  assert.equal(evaluation.suggest, true);
});

test('النسبة تحت الأرضية لا تُقترح حتى لو التاريخ كافٍ', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 20, 4), {
    activeEmployees: 25,
    historyRatios: calmHistory(30, 0.05),
  });
  assert.equal(evaluation.lateRatio, 0.2);
  assert.equal(evaluation.suggest, false);
});

test('زيادة التشتت ترفع العتبة (MAD)', () => {
  const volatileHistory = [0, 0.5, 0.1, 0.4, 0.05, 0.45, 0.15, 0.35, 0.02, 0.4, 0.1, 0.3, 0.08, 0.25, 0.12, 0.33];
  const evaluation = evaluateDay(sample(NORMAL_DAY, 20, 7), {
    activeEmployees: 25,
    historyRatios: volatileHistory,
  });
  assert.equal(evaluation.rule, 'HISTORY');
  assert.ok(
    evaluation.threshold > NABD_CONSTANTS.HISTORY_FLOOR,
    'التشتت يجب أن يرفع العتبة فوق الأرضية'
  );
});

test('عينة صغيرة: لا يُقترح مهما كانت النسبة', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 11, 11), {
    activeEmployees: 40, // الحد الأدنى = max(5, 12) = 12
    historyRatios: calmHistory(20),
  });
  assert.equal(evaluation.sampleOk, false);
  assert.equal(evaluation.minSample, 12);
  assert.equal(evaluation.suggest, false);
  assert.equal(evaluation.lateRatio, 1);
});

test('عينة عند الحد الأدنى تماماً تُفحص', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 12, 8), {
    activeEmployees: 40,
    historyRatios: calmHistory(20),
  });
  assert.equal(evaluation.sampleOk, true);
  assert.equal(evaluation.suggest, true); // 66% ≥ العتبة
});

test('تاريخ قصير (<14 يوم عمل): العتبة الثابتة 0.40 فقط', () => {
  const below = evaluateDay(sample(NORMAL_DAY, 20, 7), {
    activeEmployees: 25,
    historyRatios: calmHistory(10), // 10 < 14
  });
  assert.equal(below.rule, 'FIXED');
  assert.equal(below.threshold, NABD_CONSTANTS.FIXED_THRESHOLD);
  assert.equal(below.suggest, false); // 35% < 40%

  const above = evaluateDay(sample(NORMAL_DAY, 20, 9), {
    activeEmployees: 25,
    historyRatios: calmHistory(10),
  });
  assert.equal(above.rule, 'FIXED');
  assert.equal(above.threshold, NABD_CONSTANTS.FIXED_THRESHOLD);
  assert.equal(above.suggest, true); // 45% ≥ 40%
});

test('تاريخ فارغ تماماً: عتبة ثابتة 0.40', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 20, 7), {
    activeEmployees: 25,
    historyRatios: [],
  });
  assert.equal(evaluation.historyWorkdays, 0);
  assert.equal(evaluation.rule, 'FIXED');
  assert.equal(evaluation.threshold, NABD_CONSTANTS.FIXED_THRESHOLD);
  assert.equal(evaluation.lateRatio, 0.35);
  assert.equal(evaluation.suggest, false);
});

test('النسبة 40% بالضبط مع تاريخ قصير تُقترح (>=)', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 20, 8), {
    activeEmployees: 25,
    historyRatios: calmHistory(5),
  });
  assert.equal(evaluation.threshold, 0.4);
  assert.equal(evaluation.lateRatio, 0.4);
  assert.equal(evaluation.suggest, true);
});

test('يوم بلا حضور (عطلة رسمية) لا يُقترح', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 0, 0), {
    activeEmployees: 25,
    historyRatios: calmHistory(20),
  });
  assert.equal(evaluation.suggest, false);
  assert.equal(evaluation.reason, 'لا يوجد حضور في هذا اليوم');
});

test('الجمعة (عطلة أسبوعية) لا تُقترح حتى مع حضور ونسبة عالية', () => {
  assert.equal(isWeekend(FRIDAY), true);
  assert.equal(isWeekend(NORMAL_DAY), false);
  const evaluation = evaluateDay(sample(FRIDAY, 20, 20), {
    activeEmployees: 25,
    historyRatios: calmHistory(20),
  });
  assert.equal(evaluation.suggest, false);
  assert.equal(evaluation.reason, 'عطلة أسبوعية');
});

test('السبت عطلة أسبوعية', () => {
  assert.equal(isWeekend('2026-11-14'), true); // السبت
});

test('موظفون نشطون قليلون: الحد الأدنى للعينة هو 5', () => {
  const evaluation = evaluateDay(sample(NORMAL_DAY, 10, 2), {
    activeEmployees: 12,
    historyRatios: calmHistory(13), // 13 < 14 → FIXED
  });
  assert.equal(evaluation.rule, 'FIXED');
  assert.equal(evaluation.minSample, 5); // max(5, ceil(0.3*12)=4)
  assert.equal(evaluation.sampleOk, true);
  assert.equal(evaluation.lateRatio, 0.2);
  assert.equal(evaluation.suggest, false); // 20% < 40%
});

test('صياغة رسالة الإشعار بالملاحظة لا الاتهام وتذكر تاريخ اليوم المعني', () => {
  const message = buildNabdMessage(0.45, '2026-11-08');
  assert.equal(message, 'لوحظ أن 45% من الفريق تأخروا يوم الأحد 8 نوفمبر. هل تعتمده يوماً استثنائياً؟');
  assert.ok(!message.includes('مخالف'), 'الرسالة ملاحظة وليست اتهاماً');
  assert.ok(!message.includes('تأخروا اليوم'), 'لا تُستخدم كلمة اليوم بدل التاريخ');
  assert.equal(formatArabicDay('2026-11-08'), 'الأحد 8 نوفمبر');
});

test('suggestExemptCap: فارغ = null (لا متأخرين)', () => {
  assert.equal(suggestExemptCap([]), null);
  assert.equal(suggestExemptCap([Number.NaN, Number.POSITIVE_INFINITY]), null);
});

test('suggestExemptCap: متأخر واحد يستخدم أرضية 10 دقائق (×3 = +30)', () => {
  // median=600، MAD=0 → 600 + 3*max(0,10) = 630
  assert.equal(suggestExemptCap([600]), 630);
});

test('suggestExemptCap: median + 3*max(1.4826*MAD, 10) مقرّباً للأعلى لـ5', () => {
  // الوسيط 585، MAD=10 → 585 + 3*14.826 = 629.478 → 630
  assert.equal(suggestExemptCap([570, 580, 590, 600]), 630);
  // الوسيط 570، MAD=30 → 570 + 3*44.478 = 703.434 → 705
  assert.equal(suggestExemptCap([540, 600]), 705);
  // التقريب للأعلى لـ5: 601+30=631 → 635
  assert.equal(suggestExemptCap([601]), 635);
});

test('formatDateKey و isWeekend يعملان على تاريخ مفتاح', () => {
  assert.equal(formatDateKey(new Date(2026, 10, 10)), '2026-11-10');
  assert.equal(isWeekend('2026-11-10'), false);
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
