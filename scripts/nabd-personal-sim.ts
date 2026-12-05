/**
 * scripts/nabd-personal-sim.ts
 * — محاكاة الطبقة الثانية (إيقاع الموظف الشخصي) ببيانات مولَّدة، بلا قاعدة بيانات.
 * يستدعي الدالة النقية evaluatePersonalDay / evaluateRecent من lib/nabd/personal-rhythm.
 * بذرة عشوائية ثابتة (mulberry32) لأرقام قابلة لإعادة الإنتاج.
 *
 * لكل حجم فريق (10، 25، 50): 100 تكرار × 120 يوم عمل.
 * لكل موظف: وسيط شخصي بين 08:20 و09:10، سيغما شخصية بين 4 و14 دقيقة،
 * صدمة يومية مشتركة N(0,6) وصدمة الفريق، وضجيج فردي بتوزيع t بخمس درجات حرية
 * مُعاد تحجيمه ليكون انحرافه المعياري مساوياً لسيغما الموظف.
 *
 * التشغيل: npx tsx scripts/nabd-personal-sim.ts
 */

import { formatDateKey, isWeekend } from '../lib/nabd/exceptional-day';
import {
  evaluatePersonalDay,
  evaluateRecent,
  type PersonalRhythmInput,
} from '../lib/nabd/personal-rhythm';

const SEED = 20261205;
const SIZES = [10, 25, 50];
const REPS = 100;
const DAYS = 120;
const WARMUP_DAYS = 10; // أول 10 أيام بلا خط أساس كافٍ (≥10 ملاحظات لازمة للحكم)
const TARGET_DAY_INDEX = 60; // يوم تجارب الانحراف المفرد/الجماعي/الانجراف
const DRIFT_DAYS = 20;

const NO_EXCLUDED: Set<string> = new Set();
const NO_LEAVES: Map<number, Set<string>> = new Map();

// ── RNG ثابت البذرة + توزيعات ────────────────────────────────────────────────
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
    if (s >= 1 || s === 0) return 0; // حماية من RNG متدهور — لا حلقة لا نهائية
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    spare = v * mul;
    return u * mul;
  };
}

/** ضجيج t بخمس درجات حرية مُعاد تحجيمه: انحرافه المعياري = sigma الفعلي للموظف */
function makeTNoise(normal: () => number): (sigma: number) => number {
  const tSd = Math.sqrt(5 / 3); // انحراف t(5) الخام = sqrt(df/(df-2))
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
  const cursor = new Date(2026, 0, 5); // الاثنين 2026-01-05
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
  // وسيط شخصي بين 08:20 (500) و09:10 (550)، سيغما شخصية بين 4 و14
  const medians = ids.map(() => 500 + rng() * 50);
  const sigmas = ids.map(() => 4 + rng() * 10);
  const arrivals = new Map<number, Map<string, number>>();
  ids.forEach((id) => arrivals.set(id, new Map()));

  for (const day of days) {
    const sharedShock = normal() * 6; // N(0, 6) مشتركة على الفريق كله ذلك اليوم
    ids.forEach((id, i) => {
      const arrival = medians[i] + sharedShock + tNoise(sigmas[i]);
      arrivals.get(id)!.set(day, arrival);
    });
  }
  return { arrivals, ids };
}

function dayInput(
  rep: SimRep,
  date: string,
  disableTeamShift = false
): PersonalRhythmInput {
  return {
    arrivals: rep.arrivals,
    excludedDays: NO_EXCLUDED,
    leaveDays: NO_LEAVES,
    date,
    activeEmployeeIds: rep.ids,
    disableTeamShift,
  };
}

function pct(numerator: number, denominator: number): string {
  if (denominator === 0) return '—';
  return `${((numerator / denominator) * 100).toFixed(2)}%`;
}

function setArrival(rep: SimRep, id: number, day: string, minutes: number) {
  rep.arrivals.get(id)!.set(day, minutes);
}

function getArrival(rep: SimRep, id: number, day: string): number {
  return rep.arrivals.get(id)!.get(day)!;
}

// ── المحاكاة ─────────────────────────────────────────────────────────────────
function main() {
  const rng = mulberry32(SEED);
  const normal = makeNormal(rng);
  const tNoise = makeTNoise(normal);
  const days = buildWorkdays(DAYS);
  const targetDay = days[TARGET_DAY_INDEX];

  console.log(
    `نبض — محاكاة الطبقة الثانية (إيقاع الموظف الشخصي) | البذرة=${SEED} | ` +
      `${REPS} تكرار × ${DAYS} يوم عمل | الأيام الطبیعیة: بمحاكاة كاملة (بلا استثناء/إجازات)`
  );

  for (const size of SIZES) {
    let judgedEmployeeDays = 0;
    let unusualEmployeeDays = 0;

    const detection = new Map<number, number>([
      [20, 0],
      [30, 0],
      [45, 0],
    ]);
    let allLateWithShiftSum = 0;
    let allLateWithoutShiftSum = 0;

    let driftFlaggedReps = 0;
    let driftFirstDaySum = 0;
    let driftRepeatReps = 0;

    for (let repIndex = 0; repIndex < REPS; repIndex++) {
      const rep = generateRep(size, days, rng, normal, tNoise);
      const focusId = rep.ids[0];

      // (أ) المعدل الطبيعي في الأيام العادية + متوسط المعلَّمين يومياً
      let focusMedianAtTarget: number | null = null;
      for (let d = WARMUP_DAYS; d < DAYS; d++) {
        const evals = evaluatePersonalDay(dayInput(rep, days[d]));
        for (const ev of evals) {
          if (ev.status === 'INSUFFICIENT_HISTORY' || ev.status === 'NO_ARRIVAL') continue;
          judgedEmployeeDays++;
          if (ev.status === 'UNUSUAL_LATE') unusualEmployeeDays++;
          if (d === TARGET_DAY_INDEX && ev.employeeId === focusId) {
            focusMedianAtTarget = ev.medianMinutes;
          }
        }
      }

      // (ب) كشف انحراف مفرد لموظف واحد: وصوله = وسيطه الشخصي + Δ
      if (focusMedianAtTarget !== null) {
        const original = getArrival(rep, focusId, targetDay);
        for (const delta of [20, 30, 45]) {
          setArrival(rep, focusId, targetDay, focusMedianAtTarget + delta);
          const ev = evaluatePersonalDay(dayInput(rep, targetDay)).find(
            (e) => e.employeeId === focusId
          )!;
          if (ev.status === 'UNUSUAL_LATE') detection.set(delta, detection.get(delta)! + 1);
        }
        setArrival(rep, focusId, targetDay, original);
      }

      // (ج) يوم تأخر فيه الجميع +25 دقيقة: التعليمات مع teamShift وبدونه
      rep.ids.forEach((id) =>
        setArrival(rep, id, targetDay, getArrival(rep, id, targetDay) + 25)
      );
      const withShiftCount = evaluatePersonalDay(dayInput(rep, targetDay)).filter(
        (e) => e.status === 'UNUSUAL_LATE'
      ).length;
      const withoutShiftCount = evaluatePersonalDay(dayInput(rep, targetDay, true)).filter(
        (e) => e.status === 'UNUSUAL_LATE'
      ).length;
      allLateWithShiftSum += withShiftCount;
      allLateWithoutShiftSum += withoutShiftCount;
      rep.ids.forEach((id) =>
        setArrival(rep, id, targetDay, getArrival(rep, id, targetDay) - 25)
      );

      // (د) موظف ينجرف +1.5 دقيقة/يوم لمدة 20 يوماً ابتداءً من يوم الهدف
      const driftOriginals: number[] = [];
      for (let k = 0; k < DRIFT_DAYS; k++) {
        const day = days[TARGET_DAY_INDEX + k];
        const original = getArrival(rep, focusId, day);
        driftOriginals.push(original);
        setArrival(rep, focusId, day, original + 1.5 * (k + 1));
      }
      let firstFlaggedDay: number | null = null;
      for (let k = 0; k < DRIFT_DAYS; k++) {
        const ev = evaluatePersonalDay(dayInput(rep, days[TARGET_DAY_INDEX + k])).find(
          (e) => e.employeeId === focusId
        )!;
        if (ev.status === 'UNUSUAL_LATE') {
          firstFlaggedDay = k + 1;
          break;
        }
      }
      if (firstFlaggedDay !== null) {
        driftFlaggedReps++;
        driftFirstDaySum += firstFlaggedDay;
      }
      const recentAtDriftEnd = evaluateRecent(
        dayInput(rep, days[TARGET_DAY_INDEX + DRIFT_DAYS - 1])
      ).find((r) => r.employeeId === focusId)!;
      if (recentAtDriftEnd.repeat) driftRepeatReps++;
      for (let k = 0; k < DRIFT_DAYS; k++) {
        setArrival(rep, focusId, days[TARGET_DAY_INDEX + k], driftOriginals[k]);
      }
    }

    const evaluatedDaysTotal = REPS * (DAYS - WARMUP_DAYS);
    console.log(`\n=== حجم الفريق: ${size} موظفاً ===`);
    console.log(
      `(أ) أيام طبيعية: UNUSUAL_LATE = ${unusualEmployeeDays}/${judgedEmployeeDays} موظف-يوم ` +
        `(${pct(unusualEmployeeDays, judgedEmployeeDays)}) | ` +
        `متوسط المعلَّمين يومياً = ${(unusualEmployeeDays / evaluatedDaysTotal).toFixed(2)}`
    );
    console.log(
      `(ب) كشف انحراف مفرد (موظف 1 في ${targetDay}، ${REPS} تكرار): ` +
        [20, 30, 45].map((d) => `+${d}: ${pct(detection.get(d)!, REPS)}`).join(' | ')
    );
    console.log(
      `(ج) يوم الجميع +25: متوسط المعلَّمين مع teamShift = ${(allLateWithShiftSum / REPS).toFixed(2)} | ` +
        `بدون teamShift = ${(allLateWithoutShiftSum / REPS).toFixed(2)}`
    );
    console.log(
      `(د) انجراف +1.5 دقيقة/يوم × ${DRIFT_DAYS} يوم: عُلِّم في ${driftFlaggedReps}/${REPS} تكرار ` +
        `(${pct(driftFlaggedReps, REPS)}) | ` +
        `أول تعليم (متوسط عند المعلَّمين) = يوم انجراف رقم ` +
        `${driftFlaggedReps > 0 ? (driftFirstDaySum / driftFlaggedReps).toFixed(1) : '—'} | ` +
        `صُنّف "تكرار" (آخر 5 أيام) في ${driftRepeatReps}/${REPS} تكرار (${pct(driftRepeatReps, REPS)})`
    );
  }
}

main();
