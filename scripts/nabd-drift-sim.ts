/**
 * scripts/nabd-drift-sim.ts
 * — محاكاة الطبقة الثالثة (ملاحظة التغيّر الهادئ) ببيانات مولَّدة، بلا قاعدة بيانات.
 * يستدعي الدالة النقية evaluateDrift من lib/nabd/drift.
 *
 * البذرة ثابتة قابلة لإعادة الإنتاج، ويمكن تجاوزها للضبط عبر:
 *   $env:NABD_DRIFT_SIM_SEED=111; npx tsx scripts/nabd-drift-sim.ts
 * (بذرة الضبط مختلفة عمداً عن بذرة التقرير النهائي الافتراضية).
 *
 * لكل حجم (10، 25، 50): 100 تكرار × 150 يوم عمل. لكل موظف: وسيط شخصي بين
 * 08:20 و09:10، سيغما شخصية 4–14 دقيقة، صدمة يومية مشتركة N(0,6)، وضجيج
 * فردي t بخمس درجات حرية مُعاد تحجيمه بانحراف معياري = سيغما الموظف.
 */

import { formatDateKey, isWeekend } from '../lib/nabd/exceptional-day';
import { evaluateDrift, type DriftInput } from '../lib/nabd/drift';

const SEED_ENV = Number(process.env.NABD_DRIFT_SIM_SEED ?? '20261207');
const SEED = Number.isFinite(SEED_ENV) && SEED_ENV > 0 ? Math.floor(SEED_ENV) : 20261207;
const SIZES = [10, 25, 50];
const REPS = 100;
const DAYS = 150;
const TARGET_INDEX = 80; // يوم بدء التجارب (انجراف/تحول/أسبوع سيئ/فريق)
const DRIFT_DAYS = 20;
const STEP_END_INDEX = DAYS - 1;

const NO_EXCLUDED: Set<string> = new Set();
const NO_LEAVES: Map<number, Set<string>> = new Map();

// ── RNG ثابت البذرة + توزيعات (نفس أسلوب nabd-personal-sim) ─────────────────
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t ^= t + Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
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
    let v = 0;
    let s = 0;
    let guard = 0;
    do {
      u = rng() * 2 - 1;
      v = rng() * 2 - 1;
      s = u * u + v * v;
      guard++;
    } while ((s >= 1 || s === 0) && guard < 100);
    if (s >= 1 || s === 0) return 0;
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    spare = v * mul;
    return u * mul;
  };
}

/** ضجيج t(5) مُعاد تحجيمه: انحرافه المعياري = sigma الفعلي للموظف */
function makeTNoise(normal: () => number): (sigma: number) => number {
  const tSd = Math.sqrt(5 / 3);
  return (sigma: number) => {
    let chi2 = 0;
    for (let i = 0; i < 5; i++) {
      const z = normal();
      chi2 += z * z;
    }
    const t = normal() / Math.sqrt(chi2 / 5);
    return (sigma * t) / tSd;
  };
}

// ── توليد الأيام والوصول ─────────────────────────────────────────────────────
function buildWorkdays(count: number): string[] {
  const days: string[] = [];
  const cursor = new Date(2026, 0, 5);
  cursor.setHours(0, 0, 0, 0);
  while (days.length < count) {
    const key = formatDateKey(cursor);
    if (!isWeekend(key)) days.push(key);
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

interface SimRep {
  arrivals: Map<number, Map<string, number>>;
  ids: number[];
}

function generateRep(
  size: number,
  days: string[],
  rng: () => number,
  normal: () => number,
  tNoise: (sigma: number) => number
): SimRep {
  const ids = Array.from({ length: size }, (_, i) => i + 1);
  const medians = ids.map(() => 500 + rng() * 50);
  const sigmas = ids.map(() => 4 + rng() * 10);
  const arrivals = new Map<number, Map<string, number>>();
  ids.forEach((id) => arrivals.set(id, new Map()));
  for (const day of days) {
    const sharedShock = normal() * 6;
    ids.forEach((id, i) => {
      arrivals.get(id)!.set(day, medians[i] + sharedShock + tNoise(sigmas[i]));
    });
  }
  return { arrivals, ids };
}

function dayInput(rep: SimRep, date: string, disableTeamDrift = false): DriftInput {
  return {
    arrivals: rep.arrivals,
    excludedDays: NO_EXCLUDED,
    leaveDays: NO_LEAVES,
    date,
    activeEmployeeIds: rep.ids,
    disableTeamDrift,
  };
}

function pct(numerator: number, denominator: number): string {
  if (denominator === 0) return '—';
  return `${((numerator / denominator) * 100).toFixed(2)}%`;
}

function getArrival(rep: SimRep, id: number, day: string): number {
  return rep.arrivals.get(id)!.get(day)!;
}

function setArrival(rep: SimRep, id: number, day: string, minutes: number) {
  rep.arrivals.get(id)!.set(day, minutes);
}

/** يطبّق تعديلات على خلايا ثم يعيدها لأصلها (يحفظ القيم الأصلية) */
function withOffsets(
  rep: SimRep,
  cells: Array<{ id: number; day: string; offset: number }>,
  fn: () => void
) {
  const originals = cells.map((c) => getArrival(rep, c.id, c.day));
  cells.forEach((c, i) => setArrival(rep, c.id, c.day, originals[i] + c.offset));
  try {
    fn();
  } finally {
    cells.forEach((c, i) => setArrival(rep, c.id, c.day, originals[i]));
  }
}

function main() {
  const rng = mulberry32(SEED);
  const normal = makeNormal(rng);
  const tNoise = makeTNoise(normal);
  const days = buildWorkdays(DAYS);
  const targetDay = days[TARGET_INDEX];

  console.log(
    `نبض — محاكاة الطبقة الثالثة (التغيّر الهادئ) | البذرة=${SEED} | ` +
      `${REPS} تكرار × ${DAYS} يوم عمل لكل حجم | يوم التجارب يبدأ ${targetDay}`
  );

  for (const size of SIZES) {
    // (أ)
    let judgedEmployeeDays = 0;
    let falseFlagged = 0;
    // (ب)
    let driftDetectedReps = 0;
    let driftFirstDaySum = 0;
    // (ج)
    let stepFlaggedReps = 0;
    let stepFirstSum = 0;
    let stepLastSum = 0;
    let stepStillFlaggedAtEnd = 0;
    // (د)
    let badWeekFlaggedAt89 = 0;
    let badWeekFlaggedAny = 0;
    // (هـ)
    let teamAllWithSum = 0;
    let teamAllWithoutSum = 0;

    for (let repIndex = 0; repIndex < REPS; repIndex++) {
      const rep = generateRep(size, days, rng, normal, tNoise);
      const focusId = rep.ids[0];

      // (أ) تنبيهات خاطئة في الأيام الطبيعية: من اكتمال النافذتين (مؤشر 39)
      for (let d = 39; d < DAYS; d++) {
        const evals = evaluateDrift(dayInput(rep, days[d]));
        for (const ev of evals) {
          if (ev.status === 'INSUFFICIENT_HISTORY') continue;
          judgedEmployeeDays++;
          if (ev.status === 'DRIFT_LATE') falseFlagged++;
        }
      }

      // (ب) انجراف +1.5 دقيقة/يوم × 20 يوماً للموظف 1
      const driftCells = Array.from({ length: DRIFT_DAYS }, (_, k) => ({
        id: focusId,
        day: days[TARGET_INDEX + k],
        offset: 1.5 * (k + 1),
      }));
      withOffsets(rep, driftCells, () => {
        for (let k = 0; k < DRIFT_DAYS; k++) {
          const ev = evaluateDrift(dayInput(rep, days[TARGET_INDEX + k])).find(
            (e) => e.employeeId === focusId
          )!;
          if (ev.status === 'DRIFT_LATE') {
            driftDetectedReps++;
            driftFirstDaySum += k + 1;
            break;
          }
        }
      });

      // (ج) تحول دائم +25 دقيقة من يوم الهدف حتى النهاية للموظف 1
      const stepCells = Array.from({ length: DAYS - TARGET_INDEX }, (_, k) => ({
        id: focusId,
        day: days[TARGET_INDEX + k],
        offset: 25,
      }));
      withOffsets(rep, stepCells, () => {
        let first: number | null = null;
        let last: number | null = null;
        for (let d = TARGET_INDEX; d < DAYS; d++) {
          const ev = evaluateDrift(dayInput(rep, days[d])).find(
            (e) => e.employeeId === focusId
          )!;
          if (ev.status === 'DRIFT_LATE') {
            const offsetDay = d - TARGET_INDEX + 1;
            if (first === null) first = offsetDay;
            last = offsetDay;
          }
          if (d === STEP_END_INDEX && ev.status === 'DRIFT_LATE') stepStillFlaggedAtEnd++;
        }
        if (first !== null && last !== null) {
          stepFlaggedReps++;
          stepFirstSum += first;
          stepLastSum += last;
        }
      });

      // (د) أسبوع سيئ واحد: +35 لأيام الهدف الثلاثة الأولى ثم عودة — يُقيَّم عند مؤشر 89
      const badCells = [0, 1, 2].map((k) => ({
        id: focusId,
        day: days[TARGET_INDEX + k],
        offset: 35,
      }));
      withOffsets(rep, badCells, () => {
        let anyFlagged = false;
        for (let d = TARGET_INDEX; d <= TARGET_INDEX + 9; d++) {
          const ev = evaluateDrift(dayInput(rep, days[d])).find(
            (e) => e.employeeId === focusId
          )!;
          if (ev.status === 'DRIFT_LATE') anyFlagged = true;
          if (d === TARGET_INDEX + 9 && ev.status === 'DRIFT_LATE') badWeekFlaggedAt89++;
        }
        if (anyFlagged) badWeekFlaggedAny++;
      });

      // (هـ) الفريق كله +20 من يوم الهدف لمدة 20 يوماً — التقييم في اليوم العشرين
      const teamCells: Array<{ id: number; day: string; offset: number }> = [];
      for (let k = 0; k < DRIFT_DAYS; k++) {
        for (const id of rep.ids) {
          teamCells.push({ id, day: days[TARGET_INDEX + k], offset: 20 });
        }
      }
      withOffsets(rep, teamCells, () => {
        const atDay = days[TARGET_INDEX + DRIFT_DAYS - 1];
        teamAllWithSum += evaluateDrift(dayInput(rep, atDay)).filter(
          (e) => e.status === 'DRIFT_LATE'
        ).length;
        teamAllWithoutSum += evaluateDrift(dayInput(rep, atDay, true)).filter(
          (e) => e.status === 'DRIFT_LATE'
        ).length;
      });
    }

    console.log('');
    console.log(`=== حجم الفريق: ${size} موظفاً ===`);
    console.log(
      `(أ) أيام طبيعية: تنبيهات خاطئة = ${falseFlagged}/${judgedEmployeeDays} موظف-يوم (${pct(falseFlagged, judgedEmployeeDays)})`
    );
    console.log(
      `(ب) انجراف +1.5/يوم ×20: كُشف في ${driftDetectedReps}/${REPS} تكرار (${pct(driftDetectedReps, REPS)}) | ` +
        `أول تعليم (متوسط عند المكتشَفين) = يوم انجراف ` +
        `${driftDetectedReps > 0 ? (driftFirstDaySum / driftDetectedReps).toFixed(1) : '—'}`
    );
    console.log(
      `(ج) تحول دائم +25: عُلِّم في ${stepFlaggedReps}/${REPS} (${pct(stepFlaggedReps, REPS)}) | ` +
        `أول تعليم (متوسط) = يوم ` +
        `${stepFlaggedReps > 0 ? (stepFirstSum / stepFlaggedReps).toFixed(1) : '—'} | ` +
        `آخر تعليم (متوسط) = يوم ` +
        `${stepFlaggedReps > 0 ? (stepLastSum / stepFlaggedReps).toFixed(1) : '—'} | ` +
        `ما زال مُعلَّماً في اليوم الأخير: ${pct(stepStillFlaggedAtEnd, REPS)}`
    );
    console.log(
      `(د) أسبوع سيئ واحد (+35 ×3 أيام ثم عودة): تعليم خاطئ عند نهاية النافذة (مؤشر 89) = ${pct(badWeekFlaggedAt89, REPS)} | ` +
        `تعليم في أي يوم من أيام النافذة العشرة = ${pct(badWeekFlaggedAny, REPS)}`
    );
    console.log(
      `(هـ) الفريق كله +20 لمدة 20 يوماً (تقييم اليوم العشرين): متوسط المعلَّمين مع teamDrift = ${(teamAllWithSum / REPS).toFixed(2)} | ` +
        `بدون teamDrift = ${(teamAllWithoutSum / REPS).toFixed(2)}`
    );
  }
}

main();
