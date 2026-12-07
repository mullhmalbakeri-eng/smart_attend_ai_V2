/**
 * scripts/nabd-eval.ts — سكربت تقييم مقارن لطبقات نبض الثلاث (محاكاة نقية، بلا قاعدة بيانات).
 *
 * يستدعي الدوال الفعلية: evaluateDay (الطبقة 1)، evaluatePersonalDay/evaluateRecent
 * (الطبقة 2)، evaluateDrift (الطبقة 3). لا يغيّر أي ثابت في lib/nabd.
 *
 * التشغيل: npx tsx scripts/nabd-eval.ts
 * المخرجات الحرفية تُحفظ في docs/eval-results.md مع البذرة والإعدادات ورقم الـcommit.
 */

import {
  NABD_CONSTANTS,
  evaluateDay,
} from '../lib/nabd/exceptional-day';
import {
  PERSONAL_CONFIG,
  evaluatePersonalDay,
  evaluateRecent,
  previousWorkdays,
  workdaysUpTo,
} from '../lib/nabd/personal-rhythm';
import { DRIFT_CONFIG, evaluateDrift } from '../lib/nabd/drift';

// بذرة ثابتة جديدة (غير المستخدمة في أي سكربت سابق: 20261205 و20261207 مستخدمتان)
const SEED = 20261208;
const TEST_DATE = '2026-12-07'; // اثنين — يوم عمل
const SIZES = [10, 25, 50] as const;
const PRESENCE_P = 0.9; // حضور الموظف في أي يوم (غياب 10%)
const L1_HISTORY_DAYS = 40;
const L1_REPS = 500; // أيام عادية و500 يوم ظرف عام لكل (شركة × حجم)
const L1_DAY_NOISE_SD = 0.03; // تذبذب يومي حول نسبة التأخير المعتادة
const L1_EXC_MEAN = 0.5; // ظرف عام: نسبة متذبذبة حول 50%
const L1_EXC_SD = 0.13;
const L2_REPS = 120;
const L2_INDIVIDUAL_SHIFT = 35; // دقيقة لموظفين مستهدفين
const L2_TEAM_SHIFT = 25; // دقيقة للفريق كله
const OFFICIAL_LATE_MINUTES = 9 * 60 + 15; // قاعدة 09:15 الرسمية
const L3_REPS = 150;
const L3_DRIFT_PER_DAY = 1.5; // دقيقة/يوم عمل
const L3_DRIFT_DAYS = 25;
const Z_95 = 1.959964;

/** مولّد عشوائي حتمي (نفس أسلوب سكربتات المحاكاة السابقة) */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNormal(rng: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    do {
      u = rng();
    } while (u <= 1e-12);
    const v = rng();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function binomial(rng: () => number, n: number, p: number): number {
  let hits = 0;
  for (let i = 0; i < n; i++) if (rng() < p) hits++;
  return hits;
}

interface Counter {
  hits: number;
  n: number;
}

function newCounter(): Counter {
  return { hits: 0, n: 0 };
}

function add(counter: Counter, hit: boolean): void {
  counter.n++;
  if (hit) counter.hits++;
}

/** فترة ثقة ويلسون 95% لنسبة */
function wilson95(counter: Counter): { pct: number; lo: number; hi: number } {
  const { hits, n } = counter;
  if (n === 0) return { pct: 0, lo: 0, hi: 0 };
  const p = hits / n;
  const z2 = Z_95 * Z_95;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = (Z_95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    pct: p * 100,
    lo: Math.max(0, (center - margin) * 100),
    hi: Math.min(100, (center + margin) * 100),
  };
}

function fmt(counter: Counter): string {
  const w = wilson95(counter);
  return `${w.pct.toFixed(1)}% [${w.lo.toFixed(1)}, ${w.hi.toFixed(1)}] (${counter.hits}/${counter.n})`;
}

// ---------------------------------------------------------------------------
// الطبقة 1: الديناميكية مقابل حدّين ثابتين 30% و40% — شركتان (10% و22%)
// ---------------------------------------------------------------------------
function runLayer1(rng: () => number, normal: () => number): void {
  console.log('## الطبقة 1: evaluateDay مقابل حد ثابت 30% وحد ثابت 40%');
  console.log(
    'الإنذار الخاطئ = نسبة العلم في الأيام العادية | الكشف = نسبة العلم في أيام الظرف العام (نسبة متذبذبة حول 50%±13%)'
  );
  console.log('الطريقة: الطبقة1=الديناميكية الفعلية (evaluateDay) | ثابت30/ثابت40 بنفس بوابات العينة/العطلة');
  console.log('');

  for (const baselineP of [0.1, 0.22]) {
    for (const size of SIZES) {
      const counters = {
        layer1False: newCounter(),
        fixed30False: newCounter(),
        fixed40False: newCounter(),
        layer1Det: newCounter(),
        fixed30Det: newCounter(),
        fixed40Det: newCounter(),
      };

      const runDay = (isExceptional: boolean) => {
        // تاريخ من أيام عمل عادية بنفس نسبة الشركة المعتادة (مع ضجيج وغياب)
        const historyRatios: number[] = [];
        for (let d = 0; d < L1_HISTORY_DAYS; d++) {
          const scannedH = binomial(rng, size, PRESENCE_P);
          if (scannedH === 0) continue;
          const pDayH = clamp(baselineP + normal() * L1_DAY_NOISE_SD, 0.005, 0.8);
          historyRatios.push(binomial(rng, scannedH, pDayH) / scannedH);
        }

        const scanned = binomial(rng, size, PRESENCE_P);
        const pToday = isExceptional
          ? clamp(L1_EXC_MEAN + normal() * L1_EXC_SD, 0.05, 0.95)
          : clamp(baselineP + normal() * L1_DAY_NOISE_SD, 0.005, 0.8);
        const late = scanned > 0 ? binomial(rng, scanned, pToday) : 0;

        const evaluation = evaluateDay(
          { date: TEST_DATE, scannedCount: scanned, lateCount: late },
          { activeEmployees: size, historyRatios }
        );
        const fixed30 = evaluation.sampleOk && evaluation.lateRatio >= 0.3;
        const fixed40 = evaluation.sampleOk && evaluation.lateRatio >= 0.4;

        if (isExceptional) {
          add(counters.layer1Det, evaluation.suggest);
          add(counters.fixed30Det, fixed30);
          add(counters.fixed40Det, fixed40);
        } else {
          add(counters.layer1False, evaluation.suggest);
          add(counters.fixed30False, fixed30);
          add(counters.fixed40False, fixed40);
        }
      };

      for (let i = 0; i < L1_REPS; i++) runDay(false);
      for (let i = 0; i < L1_REPS; i++) runDay(true);

      const company = baselineP === 0.1 ? 'شركة 10%' : 'شركة 22%';
      console.log(`### ${company} — حجم ${size}`);
      console.log(`الطبقة1 (ديناميكية): إنذار خاطئ ${fmt(counters.layer1False)} | كشف ${fmt(counters.layer1Det)}`);
      console.log(`ثابت 30%: إنذار خاطئ ${fmt(counters.fixed30False)} | كشف ${fmt(counters.fixed30Det)}`);
      console.log(`ثابت 40%: إنذار خاطئ ${fmt(counters.fixed40False)} | كشف ${fmt(counters.fixed40Det)}`);
      console.log('');
    }
  }
}

// ---------------------------------------------------------------------------
// الطبقة 2: مقابل قاعدة 09:15 الرسمية، ومع تعديل الفريق وبدونه
// ---------------------------------------------------------------------------
interface Layer2Rep {
  arrivals: Map<number, Map<string, number>>;
  ids: number[];
  targeted: Set<number>;
}

function genLayer2Rep(
  size: number,
  rng: () => number,
  normal: () => number,
  mode: 'normal' | 'individual' | 'team'
): Layer2Rep {
  const ids = Array.from({ length: size }, (_, i) => i + 1);
  const bases = new Map<number, number>();
  const sigmas = new Map<number, number>();
  for (const id of ids) {
    bases.set(id, clamp(535 + normal() * 12, 505, 565));
    sigmas.set(id, 4 + rng() * 8);
  }
  const targeted = new Set<number>();
  if (mode === 'individual') {
    for (let i = 0; i < ids.length; i += 5) targeted.add(ids[i]);
  }

  const baselineDates = previousWorkdays(TEST_DATE, PERSONAL_CONFIG.WINDOW_WORKDAYS);
  const shocks = new Map<string, number>();
  for (const day of [...baselineDates, TEST_DATE]) shocks.set(day, normal() * 3);

  const arrivals = new Map<number, Map<string, number>>();
  const put = (id: number, day: string, minutes: number) => {
    let byDay = arrivals.get(id);
    if (!byDay) {
      byDay = new Map();
      arrivals.set(id, byDay);
    }
    byDay.set(day, minutes);
  };

  for (const id of ids) {
    const base = bases.get(id)!;
    const sigma = sigmas.get(id)!;
    for (const day of baselineDates) {
      if (rng() >= PRESENCE_P) continue;
      put(id, day, clamp(base + normal() * sigma + shocks.get(day)!, 360, 1200));
    }
    if (rng() < PRESENCE_P) {
      let shift = 0;
      if (mode === 'team') shift = L2_TEAM_SHIFT;
      else if (mode === 'individual' && targeted.has(id)) shift = L2_INDIVIDUAL_SHIFT;
      const jitter = shift !== 0 ? normal() * 2 : 0;
      put(id, TEST_DATE, clamp(base + shift + jitter + normal() * sigma + shocks.get(TEST_DATE)!, 360, 1200));
    }
  }
  return { arrivals, ids, targeted };
}

function runLayer2(rng: () => number, normal: () => number): void {
  console.log('## الطبقة 2: evaluatePersonalDay مقابل قاعدة 09:15 الرسمية');
  console.log('المقاييس على أيام موظف قابلة للحكم (وصول + خط أساس كافٍ) فقط — نفس المقام لكل طريقة');
  console.log('يوم عادي: النسبة = إنذار خاطئ | يوم فردي (+35): النسبة = كشف بين المستهدفين | يوم جماعي (+25 للكل): نسبة علم (ليست كشفاً فردياً)');
  console.log('');

  for (const size of SIZES) {
    const c = {
      normalWithFalse: newCounter(),
      normalWithoutFalse: newCounter(),
      normalOfficialFalse: newCounter(),
      indivWithDet: newCounter(),
      indivWithoutDet: newCounter(),
      indivOfficialDet: newCounter(),
      teamWithFlag: newCounter(),
      teamWithoutFlag: newCounter(),
      teamOfficialFlag: newCounter(),
    };

    const evaluateRep = (rep: Layer2Rep, disableTeamShift: boolean) =>
      evaluatePersonalDay({
        arrivals: rep.arrivals,
        excludedDays: new Set<string>(),
        leaveDays: new Map<number, Set<string>>(),
        date: TEST_DATE,
        activeEmployeeIds: rep.ids,
        disableTeamShift,
      });

    for (let r = 0; r < L2_REPS; r++) {
      const normalRep = genLayer2Rep(size, rng, normal, 'normal');
      const withTeam = evaluateRep(normalRep, false);
      const withoutTeam = evaluateRep(normalRep, true);
      const withoutById = new Map(withoutTeam.map((e) => [e.employeeId, e]));
      for (const e of withTeam) {
        if (e.arrivalMinutes === null || e.status === 'INSUFFICIENT_HISTORY') continue;
        add(c.normalWithFalse, e.status === 'UNUSUAL_LATE');
        add(c.normalWithoutFalse, withoutById.get(e.employeeId)?.status === 'UNUSUAL_LATE');
        add(c.normalOfficialFalse, e.arrivalMinutes > OFFICIAL_LATE_MINUTES);
      }

      const indivRep = genLayer2Rep(size, rng, normal, 'individual');
      const indivWith = evaluateRep(indivRep, false);
      const indivWithout = evaluateRep(indivRep, true);
      const indivWithoutById = new Map(indivWithout.map((e) => [e.employeeId, e]));
      for (const e of indivWith) {
        if (!indivRep.targeted.has(e.employeeId)) continue;
        if (e.arrivalMinutes === null || e.status === 'INSUFFICIENT_HISTORY') continue;
        add(c.indivWithDet, e.status === 'UNUSUAL_LATE');
        add(c.indivWithoutDet, indivWithoutById.get(e.employeeId)?.status === 'UNUSUAL_LATE');
        add(c.indivOfficialDet, e.arrivalMinutes > OFFICIAL_LATE_MINUTES);
      }

      const teamRep = genLayer2Rep(size, rng, normal, 'team');
      const teamWith = evaluateRep(teamRep, false);
      const teamWithout = evaluateRep(teamRep, true);
      const teamWithoutById = new Map(teamWithout.map((e) => [e.employeeId, e]));
      for (const e of teamWith) {
        if (e.arrivalMinutes === null || e.status === 'INSUFFICIENT_HISTORY') continue;
        add(c.teamWithFlag, e.status === 'UNUSUAL_LATE');
        add(c.teamWithoutFlag, teamWithoutById.get(e.employeeId)?.status === 'UNUSUAL_LATE');
        add(c.teamOfficialFlag, e.arrivalMinutes > OFFICIAL_LATE_MINUTES);
      }
    }

    console.log(`### حجم ${size}`);
    console.log(`يوم عادي — إنذار خاطئ: طبقة2+تعديل ${fmt(c.normalWithFalse)} | طبقة2 بلا تعديل ${fmt(c.normalWithoutFalse)} | رسمي 09:15 ${fmt(c.normalOfficialFalse)}`);
    console.log(`يوم فردي +35 — كشف: طبقة2+تعديل ${fmt(c.indivWithDet)} | طبقة2 بلا تعديل ${fmt(c.indivWithoutDet)} | رسمي 09:15 ${fmt(c.indivOfficialDet)}`);
    console.log(`يوم جماعي +25 — نسبة علم: طبقة2+تعديل ${fmt(c.teamWithFlag)} | طبقة2 بلا تعديل ${fmt(c.teamWithoutFlag)} | رسمي 09:15 ${fmt(c.teamOfficialFlag)}`);
    console.log('');
  }
}

// ---------------------------------------------------------------------------
// الطبقة 3 مقابل الطبقة 2 على الانجراف البطيء (+1.5 دقيقة/يوم عمل لـ25 يوماً)
// ---------------------------------------------------------------------------
function runLayer3(rng: () => number, normal: () => number): void {
  console.log('## الطبقة 3 مقابل الطبقة 2: الانجراف البطيء (+1.5 دقيقة/يوم عمل لمدة 25 يوم عمل)');
  console.log('الكشف: طبقة3 = DRIFT_LATE | طبقة2 (نهائي) = UNUSUAL_LATE في اليوم الأخير | طبقة2 (تكرار) = repeat في آخر 5 أيام');
  console.log('الإنذار الخاطئ على الموظفين المستقرين بنفس التعاريف');
  console.log('');

  const dates = workdaysUpTo(TEST_DATE, 70);
  const driftStartIdx = dates.length - L3_DRIFT_DAYS;

  for (const size of SIZES) {
    const c = {
      driftL3: newCounter(),
      driftL2Final: newCounter(),
      driftL2Repeat: newCounter(),
      stableL3: newCounter(),
      stableL2Final: newCounter(),
      stableL2Repeat: newCounter(),
    };

    for (let r = 0; r < L3_REPS; r++) {
      const ids = Array.from({ length: size }, (_, i) => i + 1);
      const driftIds = new Set<number>();
      for (let i = 0; i < ids.length; i += 5) driftIds.add(ids[i]);
      const bases = new Map<number, number>();
      const sigmas = new Map<number, number>();
      for (const id of ids) {
        bases.set(id, clamp(535 + normal() * 12, 505, 565));
        sigmas.set(id, 4 + rng() * 8);
      }
      const shocks = dates.map(() => normal() * 3);

      const arrivals = new Map<number, Map<string, number>>();
      for (const id of ids) {
        const byDay = new Map<string, number>();
        const base = bases.get(id)!;
        const sigma = sigmas.get(id)!;
        dates.forEach((day, idx) => {
          if (rng() >= PRESENCE_P) return;
          const driftAdd = driftIds.has(id) && idx >= driftStartIdx ? L3_DRIFT_PER_DAY * (idx - driftStartIdx) : 0;
          byDay.set(day, clamp(base + driftAdd + normal() * sigma + shocks[idx], 360, 1200));
        });
        arrivals.set(id, byDay);
      }

      const input = {
        arrivals,
        excludedDays: new Set<string>(),
        leaveDays: new Map<number, Set<string>>(),
        date: TEST_DATE,
        activeEmployeeIds: ids,
      };
      const driftEvals = evaluateDrift(input);
      const l2Evals = evaluatePersonalDay(input);
      const l2Recent = evaluateRecent(input);
      const l2FinalById = new Map(l2Evals.map((e) => [e.employeeId, e]));
      const repeatById = new Map(l2Recent.map((e) => [e.employeeId, e.repeat]));

      for (const de of driftEvals) {
        const isDrift = driftIds.has(de.employeeId);
        const l2Final = l2FinalById.get(de.employeeId)?.status === 'UNUSUAL_LATE';
        const l2Repeat = repeatById.get(de.employeeId) ?? false;
        if (isDrift) {
          add(c.driftL3, de.status === 'DRIFT_LATE');
          add(c.driftL2Final, l2Final);
          add(c.driftL2Repeat, l2Repeat);
        } else {
          add(c.stableL3, de.status === 'DRIFT_LATE');
          add(c.stableL2Final, l2Final);
          add(c.stableL2Repeat, l2Repeat);
        }
      }
    }

    console.log(`### حجم ${size}`);
    console.log(`كشف المنحرفين: طبقة3 ${fmt(c.driftL3)} | طبقة2 نهائي ${fmt(c.driftL2Final)} | طبقة2 تكرار ${fmt(c.driftL2Repeat)}`);
    console.log(`إنذار خاطئ (مستقرون): طبقة3 ${fmt(c.stableL3)} | طبقة2 نهائي ${fmt(c.stableL2Final)} | طبقة2 تكرار ${fmt(c.stableL2Repeat)}`);
    console.log('');
  }
}

function main(): void {
  const rng = mulberry32(SEED);
  const normal = makeNormal(rng);

  console.log('# تقييم نبض — مقارنة الطبقات مقابل خطوط الأساس');
  console.log(`البذرة=${SEED} | أحجام الشركات: ${SIZES.join('، ')} | نسبة الحضور اليومية: ${PRESENCE_P} (غياب ${(1 - PRESENCE_P).toFixed(2)})`);
  console.log(
    `ثوابت الطبقة1: MIN_SAMPLE_ABSOLUTE=${NABD_CONSTANTS.MIN_SAMPLE_ABSOLUTE} MIN_SAMPLE_RATIO=${NABD_CONSTANTS.MIN_SAMPLE_RATIO} FIXED_THRESHOLD=${NABD_CONSTANTS.FIXED_THRESHOLD} HISTORY_FLOOR=${NABD_CONSTANTS.HISTORY_FLOOR} تاريخ=${L1_HISTORY_DAYS} يوماً، تكرارات=${L1_REPS}`
  );
  console.log(
    `ثوابت الطبقة2: نافذة=${PERSONAL_CONFIG.WINDOW_WORKDAYS} حد أدنى=${PERSONAL_CONFIG.MIN_BASELINE_OBS} Z=${PERSONAL_CONFIG.Z_THRESHOLD} أدنى انحراف=${PERSONAL_CONFIG.MIN_DEVIATION_MIN}د، تكرارات=${L2_REPS} لكل سيناريو`
  );
  console.log(
    `ثوابت الطبقة3: حديثة=${DRIFT_CONFIG.RECENT_N} سابقة=${DRIFT_CONFIG.PRIOR_N} Z=${DRIFT_CONFIG.Z_SHIFT} أدنى إزاحة=${DRIFT_CONFIG.MIN_SHIFT_MIN}د اتساق=${DRIFT_CONFIG.CONSISTENCY_MIN}، تكرارات=${L3_REPS}`
  );
  console.log('فترة الثقة 95% بطريقة ويلسون. كل النتائج تُكتب كما هي بلا حذف.');
  console.log('');

  runLayer1(rng, normal);
  runLayer2(rng, normal);
  runLayer3(rng, normal);
}

main();
