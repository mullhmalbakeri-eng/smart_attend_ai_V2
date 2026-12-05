import assert from 'node:assert/strict';
import { formatDateKey, isWeekend, parseDateKey } from './exceptional-day';
import {
  PERSONAL_CONFIG,
  buildArrivalsFromRows,
  evaluatePersonalDay,
  evaluateRecent,
  type PersonalRhythmInput,
} from './personal-rhythm';

// اختبارات الدالة النقية evaluatePersonalDay / evaluateRecent ببيانات مصطنعة — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/nabd/personal-rhythm.test.ts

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

/** آخر n يوم عمل قبل dateKey strictly، بتصاعدي */
function workdaysBefore(dateKey: string, n: number): string[] {
  const cursor = parseDateKey(dateKey);
  const days: string[] = [];
  while (days.length < n) {
    cursor.setDate(cursor.getDate() - 1);
    const key = formatDateKey(cursor);
    if (!isWeekend(key)) days.push(key);
  }
  return days.reverse();
}

/** أيام العمل n حتى dateKey شاملاً، بتصاعدي */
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

/** نمط خط أساس متناوب median±spread على الأيام المعطاة */
function putBaseline(
  arrivals: Map<number, Map<string, number>>,
  id: number,
  days: string[],
  medianMinutes: number,
  spread: number
) {
  days.forEach((day, i) => put(arrivals, id, day, medianMinutes + (i % 2 === 0 ? -spread : spread)));
}

function inputFor(partial: Partial<PersonalRhythmInput>): PersonalRhythmInput {
  return {
    arrivals: emptyArrivals(),
    excludedDays: new Set(),
    leaveDays: new Map(),
    date: '2026-11-10', // الثلاثاء
    activeEmployeeIds: [1],
    ...partial,
  };
}

const D = '2026-11-10'; // الثلاثاء
const BASE20 = workdaysBefore(D, 20);

console.log('\nنبض — اختبارات الطبقة الثانية: إيقاع الموظف الشخصي');

test('PERSONAL_CONFIG بالقيم المطلوبة', () => {
  assert.equal(PERSONAL_CONFIG.WINDOW_WORKDAYS, 40);
  assert.equal(PERSONAL_CONFIG.MIN_BASELINE_OBS, 10);
  assert.equal(PERSONAL_CONFIG.SIGMA_FLOOR_MIN, 5);
  assert.equal(PERSONAL_CONFIG.Z_THRESHOLD, 3);
  assert.equal(PERSONAL_CONFIG.MIN_DEVIATION_MIN, 15);
  assert.equal(PERSONAL_CONFIG.REPEAT_WINDOW, 5);
  assert.equal(PERSONAL_CONFIG.REPEAT_MIN, 2);
  assert.equal(PERSONAL_CONFIG.FAIRNESS_Z, 1.5);
});

test('لا تسرّب: تغيير d أو ما بعده لا يغيّر خط أساس d', () => {
  const arrivals = emptyArrivals();
  putBaseline(arrivals, 1, BASE20, 520, 5);
  put(arrivals, 1, D, 520);
  const before = evaluatePersonalDay(inputFor({ arrivals }))[0];
  approx(before.medianMinutes, 520);
  assert.equal(before.baselineN, 20);

  // لعب بقيم d وما بعده بعنف — خط الأساس يجب أن يبقى حرفياً كما هو
  put(arrivals, 1, D, 700);
  const future = workdaysUpTo('2026-12-31', 5);
  future.forEach((day) => put(arrivals, 1, day, 0));
  const after = evaluatePersonalDay(inputFor({ arrivals }))[0];
  assert.equal(after.medianMinutes, before.medianMinutes);
  assert.equal(after.sigmaMinutes, before.sigmaMinutes);
  assert.equal(after.baselineN, before.baselineN);
});

test('تاريخ < 10 ملاحظات → INSUFFICIENT_HISTORY ولا حكم', () => {
  const arrivals = emptyArrivals();
  putBaseline(arrivals, 1, BASE20.slice(0, 9), 520, 5);
  put(arrivals, 1, D, 530);
  const ev = evaluatePersonalDay(inputFor({ arrivals }))[0];
  assert.equal(ev.status, 'INSUFFICIENT_HISTORY');
  assert.equal(ev.baselineN, 9);
  assert.equal(ev.z, null);
  assert.equal(ev.arrivalMinutes, 530);
});

test('معتاده 08:40 ±5 ووصل 09:10 → UNUSUAL_LATE', () => {
  const arrivals = emptyArrivals();
  putBaseline(arrivals, 1, BASE20, 520, 5); // 08:40 ±5 → MAD=5, sigma=7.413
  put(arrivals, 1, D, 550); // 09:10
  const ev = evaluatePersonalDay(inputFor({ arrivals }))[0];
  approx(ev.sigmaMinutes, 1.4826 * 5);
  approx(ev.deviationMinutes, 30);
  approx(ev.adjustedMinutes, 30); // فريق من موظف واحد: لا إزاحة
  assert.equal(ev.teamShiftUsed, false);
  assert.ok((ev.z as number) >= 3, `z=${ev.z}`);
  assert.equal(ev.status, 'UNUSUAL_LATE');
});

test('معتاده 09:12 ووصل 09:20 → WITHIN_PATTERN (رغم أنه متأخر رسمياً)', () => {
  const arrivals = emptyArrivals();
  putBaseline(arrivals, 1, BASE20, 552, 5); // 09:12 ±5
  put(arrivals, 1, D, 560); // 09:20 — رسمياً LATE (>09:15) لكنه ضمن نمطه الشخصي
  const ev = evaluatePersonalDay(inputFor({ arrivals }))[0];
  approx(ev.deviationMinutes, 8);
  assert.ok(Math.abs(ev.z as number) <= PERSONAL_CONFIG.FAIRNESS_Z, `z=${ev.z}`);
  assert.equal(ev.status, 'WITHIN_PATTERN');
});

test('موظف شديد الثبات MAD=0 ووصل +8 → ليس UNUSUAL (أرضية السيغما)', () => {
  const arrivals = emptyArrivals();
  BASE20.forEach((day) => put(arrivals, 1, day, 520)); // MAD=0
  put(arrivals, 1, D, 528); // +8 فقط
  const ev = evaluatePersonalDay(inputFor({ arrivals }))[0];
  approx(ev.sigmaMinutes, PERSONAL_CONFIG.SIGMA_FLOOR_MIN); // الأرضية 5 رغم MAD=0
  approx(ev.z, 8 / 5); // 1.6 — فوق fairness لكن الانحراف < 15 و z < 3
  assert.notEqual(ev.status, 'UNUSUAL_LATE');
  assert.equal(ev.status, 'NORMAL');
});

test('الفريق كله +25 في يوم غير معتمد → صفر UNUSUAL مع teamShift، و10 بدونه', () => {
  const arrivals = emptyArrivals();
  const ids = Array.from({ length: 10 }, (_, i) => i + 1);
  const variations = [-2, -1, 0, 1, 2, -2, -1, 0, 1, 2];
  ids.forEach((id, i) => {
    const med = 500 + i * 4;
    putBaseline(arrivals, id, BASE20, med, 5);
    put(arrivals, id, D, med + 25 + variations[i]);
  });
  const base = inputFor({ arrivals, activeEmployeeIds: ids });

  const withShift = evaluatePersonalDay(base);
  const withCount = withShift.filter((e) => e.status === 'UNUSUAL_LATE').length;
  assert.ok(withShift.every((e) => e.teamShiftUsed), 'إزاحة الفريق يجب أن تُستخدم للجميع');
  withShift.forEach((e) => assert.ok(e.teamShiftMinutes > 20 && e.teamShiftMinutes < 30, `teamShift=${e.teamShiftMinutes}`));

  const withoutShift = evaluatePersonalDay({ ...base, disableTeamShift: true });
  const withoutCount = withoutShift.filter((e) => e.status === 'UNUSUAL_LATE').length;
  console.log(`    [فريق +25] UNUSUAL_LATE مع teamShift = ${withCount} | بدون teamShift = ${withoutCount}`);

  assert.equal(withCount, 0);
  assert.equal(withoutCount, 10); // لو أُطفئ تعديل أثر الفريق لعُلِّم العشرة كلهم
});

test('إزاحة الفريق لا تُستخدم تحت عتبة العدد (فريق صغير)', () => {
  const arrivals = emptyArrivals();
  const ids = [1, 2, 3, 4];
  ids.forEach((id) => putBaseline(arrivals, id, BASE20, 520, 5));
  put(arrivals, 1, D, 550); // +30 والبقية على معتادهم
  ids.slice(1).forEach((id) => put(arrivals, id, D, 520));
  const evals = evaluatePersonalDay(inputFor({ arrivals, activeEmployeeIds: ids }));
  const ev1 = evals.find((e) => e.employeeId === 1)!;
  assert.equal(ev1.teamShiftUsed, false); // البقية 3 < max(5, ceil(0.3×4)=2)... أي <5
  assert.equal(ev1.teamShiftMinutes, 0);
  assert.equal(ev1.status, 'UNUSUAL_LATE');
});

test('يوم استثنائي معتمد → EXCEPTIONAL_DAY، وأيامه خارج خطوط الأساس', () => {
  const arrivals = emptyArrivals();
  putBaseline(arrivals, 1, BASE20, 520, 5);
  put(arrivals, 1, D, 700); // وصول متطرف — لا حكم لأنه يوم معتمد
  const excluded = new Set<string>([D]);
  const ev = evaluatePersonalDay(inputFor({ arrivals, excludedDays: excluded }))[0];
  assert.equal(ev.status, 'EXCEPTIONAL_DAY');
  assert.equal(ev.z, null);

  // يوم استثنائي سابق متطرف داخل النافذة يجب ألا يدخل خط الأساس
  const extremePastDay = workdaysBefore(D, 21)[0]; // يوم العمل 21 قبل d — داخل نافذة 40
  put(arrivals, 1, extremePastDay, 800);
  const evExcludedBaseline = evaluatePersonalDay(
    inputFor({ arrivals, excludedDays: new Set([extremePastDay]) })
  )[0];
  assert.equal(evExcludedBaseline.baselineN, 20);
  approx(evExcludedBaseline.medianMinutes, 520);

  // وبدون استبعاده يدخل فعلاً (21 ملاحظة) — إثبات أن الاستبعاد هو سبب الفرق
  const evIncluded = evaluatePersonalDay(inputFor({ arrivals }))[0];
  assert.equal(evIncluded.baselineN, 21);
});

test('أيام الإجازة المعتمدة خارج خط الأساس', () => {
  const arrivals = emptyArrivals();
  putBaseline(arrivals, 1, BASE20, 520, 5);
  const leaveDay = workdaysBefore(D, 21)[0];
  put(arrivals, 1, leaveDay, 800); // قيمة متطرفة موجودة في الخريطة لكنها يوم إجازة
  put(arrivals, 1, D, 520);

  const withoutLeave = evaluatePersonalDay(inputFor({ arrivals }))[0];
  assert.equal(withoutLeave.baselineN, 21);

  const withLeave = evaluatePersonalDay(
    inputFor({ arrivals, leaveDays: new Map([[1, new Set([leaveDay])]]) })
  )[0];
  assert.equal(withLeave.baselineN, 20);
  approx(withLeave.medianMinutes, 520);
});

test('عطلة نهاية الأسبوع (جمعة) خارج خط الأساس حتى مع وصول متطرف', () => {
  assert.equal(isWeekend('2026-11-06'), true); // الجمعة قبل D
  const arrivals = emptyArrivals();
  putBaseline(arrivals, 1, BASE20, 520, 5);
  put(arrivals, 1, '2026-11-06', 800);
  put(arrivals, 1, D, 520);
  const ev = evaluatePersonalDay(inputFor({ arrivals }))[0];
  assert.equal(ev.baselineN, 20);
  approx(ev.medianMinutes, 520);
});

test('يُعتمد أول IN فقط في اليوم (بقية IN وOUT تُتجاهل)', () => {
  const arrivals = buildArrivalsFromRows([
    { employeeId: 1, dateKey: D, type: 'IN', minutes: 560 }, // IN ثانٍ أ later في المصفوفة
    { employeeId: 1, dateKey: D, type: 'OUT', minutes: 480 }, // OUT أبكر زمنياً — يُتجاهل بالنوع
    { employeeId: 1, dateKey: D, type: 'IN', minutes: 520 }, // أول IN فعلياً = الأصغر
    { employeeId: 2, dateKey: D, type: 'OUT', minutes: 500 }, // موظف بلا IN إطلاقاً
  ]);
  assert.equal(arrivals.get(1)?.get(D), 520);
  assert.equal(arrivals.get(2), undefined);
});

test('evaluateRecent: مرتان UNUSUAL_LATE في آخر 5 أيام عمل → تكرار', () => {
  const anchor = '2026-11-10';
  const window25 = workdaysUpTo(anchor, 25); // W0..W24، المرساة W24
  const baselineDays = window25.slice(0, 20);
  const recentDays = window25.slice(20); // آخر 5 أيام عمل
  assert.equal(recentDays.length, 5);
  assert.equal(recentDays[4], anchor);

  const arrivals = emptyArrivals();
  // موظف 1: خط أساس ضيق ±2 (سيغما = الأرضية 5) ثم +30 في أول يومين من النافذة
  putBaseline(arrivals, 1, baselineDays, 520, 2);
  put(arrivals, 1, recentDays[0], 550);
  put(arrivals, 1, recentDays[1], 550);
  recentDays.slice(2).forEach((day) => put(arrivals, 1, day, 520));
  // موظف 2: +30 في آخر يوم فقط → مرة واحدة، ليس تكراراً
  putBaseline(arrivals, 2, baselineDays, 520, 2);
  recentDays.slice(0, 4).forEach((day) => put(arrivals, 2, day, 520));
  put(arrivals, 2, recentDays[4], 550);

  const recent = evaluateRecent(inputFor({ arrivals, date: anchor, activeEmployeeIds: [1, 2] }));
  const r1 = recent.find((r) => r.employeeId === 1)!;
  const r2 = recent.find((r) => r.employeeId === 2)!;
  assert.deepEqual(r1.windowDates, recentDays);
  assert.equal(r1.unusualCount, 2);
  assert.deepEqual(r1.unusualDates, [recentDays[0], recentDays[1]]);
  assert.equal(r1.repeat, true);
  assert.equal(r2.unusualCount, 1);
  assert.equal(r2.repeat, false);
});

test('وصل في d بلا أي خط أساس → INSUFFICIENT_HISTORY (ليس NO_ARRIVAL)', () => {
  const arrivals = emptyArrivals();
  put(arrivals, 1, D, 540); // وصل اليوم، لكنه أول حضور له إطلاقاً
  const ev = evaluatePersonalDay(inputFor({ arrivals }))[0];
  assert.equal(ev.status, 'INSUFFICIENT_HISTORY');
  assert.equal(ev.baselineN, 0);
  assert.equal(ev.arrivalMinutes, 540);
  assert.equal(ev.medianMinutes, null);
});

test('بلا وصول في d → NO_ARRIVAL ولا حكم', () => {
  const arrivals = emptyArrivals();
  putBaseline(arrivals, 1, BASE20, 520, 5);
  const ev = evaluatePersonalDay(inputFor({ arrivals }))[0];
  assert.equal(ev.status, 'NO_ARRIVAL');
  assert.equal(ev.arrivalMinutes, null);
  assert.equal(ev.baselineN, 20);
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
