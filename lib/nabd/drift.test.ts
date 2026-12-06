import assert from 'node:assert/strict';
import { formatDateKey, isWeekend, parseDateKey } from './exceptional-day';
import {
  DRIFT_CONFIG,
  driftTeamMin,
  evaluateDrift,
  type DriftInput,
} from './drift';

// اختبارات الدالة النقية evaluateDrift ببيانات مصطنعة — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/nabd/drift.test.ts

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

function approx(actual: number | null, expected: number, eps = 1e-9) {
  assert.ok(actual !== null, `متوقع ${expected} لكن القيمة null`);
  assert.ok(Math.abs((actual as number) - expected) < eps, `متوقع ${expected} لكن القيمة ${actual}`);
}

/** آخر n يوم عمل حتى dateKey شاملاً، بتصاعدي */
function workdaysUpTo(dateKey: string, n: number): string[] {
  const cursor = parseDateKey(dateKey);
  const days: string[] = [];
  while (days.length < n) {
    const key = formatDateKey(cursor);
    if (!isWeekend(key)) days.push(key);
    cursor.setDate(cursor.getDate() - 1);
  }
  return days.reverse();
}

/** أول n يوم عمل بعد dateKey strictly، بتصاعدي */
function workdaysAfter(dateKey: string, n: number): string[] {
  const cursor = parseDateKey(dateKey);
  const days: string[] = [];
  while (days.length < n) {
    cursor.setDate(cursor.getDate() + 1);
    const key = formatDateKey(cursor);
    if (!isWeekend(key)) days.push(key);
  }
  return days;
}

function emptyArrivals(): Map<number, Map<string, number>> {
  return new Map();
}

function put(arrivals: Map<number, Map<string, number>>, id: number, day: string, minutes: number) {
  let byDay = arrivals.get(id);
  if (!byDay) {
    byDay = new Map();
    arrivals.set(id, byDay);
  }
  byDay.set(day, minutes);
}

const D = '2026-11-10'; // الثلاثاء
const ALL40 = workdaysUpTo(D, 40); // 30 prior + 10 recent للمثال الافتراضي
const PRIOR30 = ALL40.slice(0, 30);
const RECENT10 = ALL40.slice(30);

function inputFor(partial: Partial<DriftInput>): DriftInput {
  return {
    arrivals: emptyArrivals(),
    excludedDays: new Set(),
    leaveDays: new Map(),
    date: D,
    activeEmployeeIds: [1],
    ...partial,
  };
}

/** موظف واحد بنمط median±spread متناوب في النافذتين */
function stableArrivals(medianMinutes = 520, spread = 5): Map<number, Map<string, number>> {
  const arrivals = emptyArrivals();
  ALL40.forEach((day, i) =>
    put(arrivals, 1, day, medianMinutes + (i % 2 === 0 ? -spread : spread))
  );
  return arrivals;
}

console.log('\nنبض — اختبارات الطبقة الثالثة: ملاحظة التغيّر الهادئ (drift)');

test('DRIFT_CONFIG و driftTeamMin = max(5, ceil(0.3×active))', () => {
  assert.equal(DRIFT_CONFIG.RECENT_N, 10);
  assert.equal(DRIFT_CONFIG.PRIOR_N, 30);
  assert.equal(DRIFT_CONFIG.MIN_RECENT_OBS, 7);
  assert.equal(DRIFT_CONFIG.MIN_PRIOR_OBS, 15);
  assert.equal(DRIFT_CONFIG.SIGMA_FLOOR_MIN, 5);
  assert.equal(DRIFT_CONFIG.Z_SHIFT, 3);
  assert.equal(DRIFT_CONFIG.MIN_SHIFT_MIN, 12);
  assert.equal(DRIFT_CONFIG.CONSISTENCY_MIN, 0.7);
  assert.equal(driftTeamMin(10), 5);
  assert.equal(driftTeamMin(25), 8); // ceil(7.5)
  assert.equal(driftTeamMin(50), 15);
});

test('لا تسرّب من المستقبل: قيم بعد d لا تغيّر تقييم d', () => {
  const arrivals = stableArrivals();
  const before = evaluateDrift(inputFor({ arrivals }))[0];
  workdaysAfter(D, 10).forEach((day, i) => put(arrivals, 1, day, i % 2 === 0 ? 0 : 999));
  const after = evaluateDrift(inputFor({ arrivals }))[0];
  assert.equal(after.medianRecent, before.medianRecent);
  assert.equal(after.medianPrior, before.medianPrior);
  assert.equal(after.shiftMinutes, before.shiftMinutes);
  assert.equal(after.nRecent, before.nRecent);
  assert.equal(after.nPrior, before.nPrior);
});

test('موظف مستقر (08:40 ±5 في النافذتين) لا يُعلَّم', () => {
  const ev = evaluateDrift(inputFor({ arrivals: stableArrivals() }))[0];
  approx(ev.medianRecent, 520);
  approx(ev.medianPrior, 520);
  approx(ev.shiftMinutes, 0);
  assert.equal(ev.nRecent, 10);
  assert.equal(ev.nPrior, 30);
  assert.equal(ev.status, 'STABLE');
});

test('انجراف +1.5 دقيقة/يوم لمدة 20 يوماً → DRIFT_LATE', () => {
  const arrivals = emptyArrivals();
  ALL40.forEach((day, i) => {
    const base = 520 + (i % 2 === 0 ? -5 : 5);
    const drift = i >= 20 ? (i - 19) * 1.5 : 0; // آخر 20 يوم عمل: +1.5 … +30
    put(arrivals, 1, day, base + drift);
  });
  const ev = evaluateDrift(inputFor({ arrivals }))[0];
  assert.ok((ev.shiftMinutes as number) >= DRIFT_CONFIG.MIN_SHIFT_MIN, `shift=${ev.shiftMinutes}`);
  assert.ok((ev.zShift as number) >= DRIFT_CONFIG.Z_SHIFT, `zShift=${ev.zShift}`);
  assert.ok(ev.consistency >= DRIFT_CONFIG.CONSISTENCY_MIN, `consistency=${ev.consistency}`);
  assert.equal(ev.status, 'DRIFT_LATE');
});

test('أسبوع سيئ واحد (3 أيام متأخرة ثم عودة للمعتاد) لا يُعلَّم', () => {
  const arrivals = emptyArrivals();
  PRIOR30.forEach((day) => put(arrivals, 1, day, 520)); // prior ثابت تماماً 08:40
  RECENT10.forEach((day, i) => put(arrivals, 1, day, i < 3 ? 560 : 520)); // 3 أيام +40 ثم عودة
  const ev = evaluateDrift(inputFor({ arrivals }))[0];
  approx(ev.consistency, 0.3); // 3 من 10 فقط فوق وسيط prior
  approx(ev.shiftMinutes, 0); // وسيط recent لم يتحرك (الأغلبية عادت للمعتاد)
  assert.equal(ev.status, 'STABLE');
});

test('الفريق كله +20 (تغيير دوام جماعي): صفر مع teamDrift و10 بدونه', () => {
  const arrivals = emptyArrivals();
  const ids = Array.from({ length: 10 }, (_, i) => i + 1);
  ids.forEach((id, k) => {
    const med = 500 + k * 4;
    PRIOR30.forEach((day, i) => put(arrivals, id, day, med + (i % 2 === 0 ? -5 : 5)));
    RECENT10.forEach((day, i) => put(arrivals, id, day, med + 20 + (i % 2 === 0 ? -2 : 2)));
  });
  const base = inputFor({ arrivals, activeEmployeeIds: ids });

  const withTeam = evaluateDrift(base);
  const withCount = withTeam.filter((e) => e.status === 'DRIFT_LATE').length;
  assert.ok(withTeam.every((e) => e.teamDriftUsed), 'إزاحة الفريق يجب أن تُستخدم للجميع');

  const withoutTeam = evaluateDrift({ ...base, disableTeamDrift: true });
  const withoutCount = withoutTeam.filter((e) => e.status === 'DRIFT_LATE').length;
  console.log(`    [فريق +20] DRIFT_LATE مع teamDrift = ${withCount} | بدون teamDrift = ${withoutCount}`);

  assert.equal(withCount, 0);
  assert.equal(withoutCount, 10);
});

test('الأيام الاستثنائية والإجازات خارج النافذتين', () => {
  const arrivals = emptyArrivals();
  ALL40.forEach((day) => put(arrivals, 1, day, 520)); // كل القيم 08:40 بالضبط
  const exceptionalDay = PRIOR30[5];
  const leaveDay = RECENT10[3];
  put(arrivals, 1, exceptionalDay, 800); // قيمة متطرفة على يوم استثنائي معتمد
  put(arrivals, 1, leaveDay, 800); // وقيمة متطرفة على يوم إجازة معتمد

  const included = evaluateDrift(inputFor({ arrivals }))[0];
  assert.equal(included.nPrior, 30);
  assert.equal(included.nRecent, 10);

  const excluded = evaluateDrift(
    inputFor({
      arrivals,
      excludedDays: new Set([exceptionalDay]),
      leaveDays: new Map([[1, new Set([leaveDay])]]),
    })
  )[0];
  assert.equal(excluded.nPrior, 29);
  assert.equal(excluded.nRecent, 9);
  approx(excluded.medianPrior, 520);
  approx(excluded.medianRecent, 520);
  assert.equal(excluded.status, 'STABLE');
});

test('تاريخ قصير (recent<7 أو prior<15) → INSUFFICIENT_HISTORY', () => {
  const arrivals = emptyArrivals();
  // موظف 1: prior كامل، recent 5 ملاحظات فقط
  PRIOR30.forEach((day) => put(arrivals, 1, day, 520));
  RECENT10.slice(0, 5).forEach((day) => put(arrivals, 1, day, 520));
  // موظف 2: prior 10 ملاحظات فقط، recent كامل
  PRIOR30.slice(0, 10).forEach((day) => put(arrivals, 2, day, 520));
  RECENT10.forEach((day) => put(arrivals, 2, day, 520));

  const evals = evaluateDrift(inputFor({ arrivals, activeEmployeeIds: [1, 2] }));
  const ev1 = evals.find((e) => e.employeeId === 1)!;
  const ev2 = evals.find((e) => e.employeeId === 2)!;
  assert.equal(ev1.status, 'INSUFFICIENT_HISTORY');
  assert.equal(ev1.nRecent, 5);
  assert.equal(ev1.zShift, null);
  assert.equal(ev2.status, 'INSUFFICIENT_HISTORY');
  assert.equal(ev2.nPrior, 10);
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
