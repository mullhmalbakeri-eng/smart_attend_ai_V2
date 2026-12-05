/**
 * scripts/nabd-fake-test.ts
 * — False-alarm & detection test for the Nabd system.
 *
 * For each company size (10, 25, 50) we simulate 100 runs × 300 workdays.
 * Each employee has a personal late probability around 0.10 ± 0.03; a shared
 * daily shock is added and each employee's lateness is drawn independently.
 * scannedCount is therefore equal to the number of active employees, so the
 * binomial noise — and the results — actually depend on company size.
 *
 * Three injected days (30 %, 35 %, 45 %) are placed after at least 20 workdays.
 * Injected days never enter historyRatios, and the current day is never part of
 * its own history.
 *
 * Output: details for every injected day (run 1 of each size) + aggregate rates
 * over 100 runs.
 *
 * Uses the pure function evaluateDay from lib/nabd/exceptional-day.
 */

import { evaluateDay, formatDateKey, NABD_CONSTANTS } from '../lib/nabd/exceptional-day';

// ---------- configuration ----------
const SIZES = [10, 25, 50] as const;
const WORKDAYS = 300;
const RUNS = 100;
/** الحقن يبدأ بعد 20 يوم عمل على الأقل */
const MIN_INJECTION_WORKDAY = 20;
const INJECTIONS = [
  { index: 30, ratio: 0.30 },
  { index: 32, ratio: 0.35 },
  { index: 34, ratio: 0.45 },
] as const;

// ---------- helpers ----------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** أيام العمل فقط (الجمعة 5 والسبت 6 عطلة) */
function buildWorkdays(count: number): string[] {
  const dates: string[] = [];
  const d = new Date(2026, 9, 4); // 2026-10-04 بالتوقيت المحلي
  d.setHours(0, 0, 0, 0);
  while (dates.length < count) {
    const dow = d.getDay();
    if (dow !== 5 && dow !== 6) dates.push(formatDateKey(d));
    d.setDate(d.getDate() + 1);
  }
  return dates;
}

interface InjectedRecord {
  size: number;
  run: number;
  workdayIndex: number;
  date: string;
  scannedCount: number;
  lateCount: number;
  lateRatio: number;
  threshold: number;
  rule: string;
  historyLength: number;
  suggest: boolean;
}

interface RunResult {
  records: InjectedRecord[];
  falseAlarms: number;
  totalNormal: number;
  detections: Map<number, number>;
}

// ---------- one simulation run ----------
function simulateRun(cap: number, run: number): RunResult {
  const rng = mulberry32((cap * 100003 + run * 7919 + 20261205) >>> 0);

  // ميل شخصي للتأخر لكل موظف: 0.10 ± 0.03
  const personal = Array.from({ length: cap }, () => clamp01(0.10 + (rng() - 0.5) * 0.06));
  const dates = buildWorkdays(WORKDAYS);
  const injectionByIndex = new Map<number, number>(INJECTIONS.map((inj) => [inj.index, inj.ratio]));

  // تاريخ نسب أيام العمل العادية فقط — لا يدخل يوم محقون ولا اليوم الحالي
  const history: number[] = [];
  const historyDates: string[] = [];
  const injectedDates = new Set<string>();

  const records: InjectedRecord[] = [];
  const detections = new Map<number, number>();
  let falseAlarms = 0;
  let totalNormal = 0;

  for (let i = 0; i < dates.length; i++) {
    const date = dates[i];
    const injectedRatio = injectionByIndex.get(i);

    let scannedCount: number;
    let lateCount: number;

    if (injectedRatio !== undefined) {
      if (i < MIN_INJECTION_WORKDAY) {
        throw new Error(`injection at workday #${i} is before the minimum ${MIN_INJECTION_WORKDAY}`);
      }
      if (historyDates.includes(date)) {
        throw new Error(`injected day ${date} already appears in history`);
      }
      scannedCount = cap; // كل موظفي الشركة سجّلوا حضوراً — الحجم يغيّر العدد فعلياً
      lateCount = Math.round(cap * injectedRatio);
      injectedDates.add(date);
    } else {
      scannedCount = cap;
      lateCount = 0;
      const shock = (rng() - 0.5) * 0.04; // صدمة يومية مشتركة ±2%
      for (let e = 0; e < cap; e++) {
        if (rng() < clamp01(personal[e] + shock)) lateCount++;
      }
    }

    const evaluation = evaluateDay(
      { date, scannedCount, lateCount },
      { activeEmployees: cap, historyRatios: [...history] }
    );

    if (injectedRatio !== undefined) {
      records.push({
        size: cap,
        run,
        workdayIndex: i,
        date,
        scannedCount: evaluation.scannedCount,
        lateCount: evaluation.lateCount,
        lateRatio: evaluation.lateRatio,
        threshold: evaluation.threshold,
        rule: evaluation.rule,
        historyLength: evaluation.historyWorkdays,
        suggest: evaluation.suggest,
      });
      if (evaluation.suggest) {
        detections.set(injectedRatio, (detections.get(injectedRatio) ?? 0) + 1);
      }
    } else {
      totalNormal++;
      if (evaluation.suggest) falseAlarms++;
      history.push(evaluation.lateRatio);
      historyDates.push(date);
      if (history.length > NABD_CONSTANTS.HISTORY_WINDOW) {
        history.shift();
        historyDates.shift();
      }
    }
  }

  // تأكيد صريح: الأيام المحقونة لم تدخل historyRatios
  for (const injectedDate of injectedDates) {
    if (historyDates.includes(injectedDate)) {
      throw new Error(`injected day ${injectedDate} leaked into historyRatios`);
    }
  }

  return { records, falseAlarms, totalNormal, detections };
}

// ---------- reporting ----------
function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function printInjected(rec: InjectedRecord): void {
  console.log(
    `  run=${rec.run} workday#${rec.workdayIndex} ${rec.date} | size=${rec.size} | ` +
      `scanned=${rec.scannedCount} late=${rec.lateCount} ratio=${pct(rec.lateRatio)} | ` +
      `threshold=${pct(rec.threshold)} rule=${rec.rule} historyLen=${rec.historyLength} ` +
      `suggest=${rec.suggest}`
  );
}

// ---------- main ----------
console.log('=== Nabd False-alarm & Detection Test ===');
console.log(
  `sizes=${SIZES.join(',')} | workdays/run=${WORKDAYS} | runs=${RUNS} | ` +
    `injections=${INJECTIONS.map((inj) => `workday#${inj.index}=${pct(inj.ratio)}`).join(', ')} | ` +
    `minInjectionWorkday=${MIN_INJECTION_WORKDAY}`
);

const ratioCounts = new Map<number, number>();
for (const inj of INJECTIONS) {
  ratioCounts.set(inj.ratio, (ratioCounts.get(inj.ratio) ?? 0) + 1);
}

let globalFalse = 0;
let globalNormal = 0;
const globalDetections = new Map<number, number>(INJECTIONS.map((inj) => [inj.ratio, 0]));

for (const cap of SIZES) {
  let falseAlarms = 0;
  let totalNormal = 0;
  let detail: InjectedRecord[] = [];
  const detections = new Map<number, number>(INJECTIONS.map((inj) => [inj.ratio, 0]));

  for (let run = 0; run < RUNS; run++) {
    const result = simulateRun(cap, run);
    falseAlarms += result.falseAlarms;
    totalNormal += result.totalNormal;
    for (const [ratio, count] of result.detections) {
      detections.set(ratio, (detections.get(ratio) ?? 0) + count);
      globalDetections.set(ratio, (globalDetections.get(ratio) ?? 0) + count);
    }
    if (run === 0) detail = result.records;
  }

  globalFalse += falseAlarms;
  globalNormal += totalNormal;

  console.log(`\n--- Company size ${cap} ---`);
  console.log(`  active employees / scannedCount on normal days: ${cap}`);
  console.log('  injected-day details (run 1):');
  for (const rec of detail) printInjected(rec);
  console.log(
    `  historyRatios excludes injected days: true | injection starts at workday #${INJECTIONS[0].index} (>= ${MIN_INJECTION_WORKDAY}): ${INJECTIONS[0].index >= MIN_INJECTION_WORKDAY}`
  );
  console.log(
    `  false-alarm rate: ${((falseAlarms / totalNormal) * 100).toFixed(2)}% ` +
      `(${falseAlarms} / ${totalNormal} normal days)`
  );
  for (const inj of INJECTIONS) {
    const detected = detections.get(inj.ratio) ?? 0;
    const total = RUNS * (ratioCounts.get(inj.ratio) ?? 1);
    console.log(`  detection ${pct(inj.ratio)}: ${((detected / total) * 100).toFixed(1)}% (${detected} / ${total})`);
  }
}

console.log('\n--- Overall ---');
console.log(`  global false-alarm rate: ${((globalFalse / globalNormal) * 100).toFixed(2)}% (${globalFalse} / ${globalNormal})`);
for (const inj of INJECTIONS) {
  const detected = globalDetections.get(inj.ratio) ?? 0;
  const total = RUNS * SIZES.length * (ratioCounts.get(inj.ratio) ?? 1);
  console.log(`  global detection ${pct(inj.ratio)}: ${((detected / total) * 100).toFixed(1)}% (${detected} / ${total})`);
}
