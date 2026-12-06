import { mad, median } from './exceptional-day';
import { medianExcludingIndex, previousWorkdays, workdaysUpTo } from './personal-rhythm';

// نبض — الطبقة الثالثة: ملاحظة التغيّر الهادئ (drift).
// دالة نقية (بلا Prisma / بلا كتابة): تقارن وسيط وصول الموظف في آخر 10 أيام عمل
// (منتهية بـ d) بوسيط الـ 30 يوم عمل التي قبلها مباشرة، بعد تعديل أثر الفريق.
// تكشف التأخر فقط في هذه المرحلة (لا التبكير). المعلومة للمدير فقط؛ لا تغيّر
// حالة الحضور الرسمية ولا الإحصائيات. القيم لا تُقرَّب داخل المنطق.
// ما يُقيَّم عند d لا يستخدم أي بيانات بعد d إطلاقاً.

export const DRIFT_CONFIG = {
  /** عدد أيام العمل في النافذة الحديثة (تشمل d) */
  RECENT_N: 10,
  /** عدد أيام العمل في النافذة السابقة (قبل الحديثة مباشرة، بلا تداخل) */
  PRIOR_N: 30,
  /** الحد الأدنى لملاحظات النافذة الحديثة */
  MIN_RECENT_OBS: 7,
  /** الحد الأدنى لملاحظات النافذة السابقة */
  MIN_PRIOR_OBS: 15,
  /** أرضية سيغما النافذة السابقة بالدقائق */
  SIGMA_FLOOR_MIN: 5,
  /** عتبة z للإزاحة */
  Z_SHIFT: 3,
  /** الحد الأدنى للإزاحة المعدَّلة بالدقائق */
  MIN_SHIFT_MIN: 12,
  /** الحد الأدنى لاتساق الاتجاه: نسبة أيام recent الأكبر من وسيط prior */
  CONSISTENCY_MIN: 0.7,
  /** الحد المطلق الأدنى لعدد بقية الموظفين لتطبيق إزاحة الفريق */
  TEAM_MIN_ABSOLUTE: 5,
  /** النسبة الدنيا من النشطين المطلوبة لإزاحة الفريق */
  TEAM_MIN_RATIO: 0.3,
} as const;

/** TEAM_MIN = max(5, ceil(0.3 × activeCount)) */
export function driftTeamMin(activeCount: number): number {
  const active = Number.isFinite(activeCount) ? Math.max(0, activeCount) : 0;
  return Math.max(
    DRIFT_CONFIG.TEAM_MIN_ABSOLUTE,
    Math.ceil(DRIFT_CONFIG.TEAM_MIN_RATIO * active)
  );
}

export type DriftStatus = 'DRIFT_LATE' | 'STABLE' | 'INSUFFICIENT_HISTORY';

export interface DriftInput {
  /** employeeId → (dateKey yyyy-MM-dd → دقائق من منتصف الليل لأول دخول IN في اليوم) */
  arrivals: Map<number, Map<string, number>>;
  /** أيام استثنائية معتمدة (DayFlag APPROVED) بصيغة yyyy-MM-dd */
  excludedDays: Set<string>;
  /** employeeId → أيام إجازاته المعتمدة بصيغة yyyy-MM-dd */
  leaveDays: Map<number, Set<string>>;
  /** تاريخ التقييم yyyy-MM-dd (النافذة الحديثة تنتهي به) */
  date: string;
  /** كل الموظفين النشطين (لعدّاد عتبة إزاحة الفريق) */
  activeEmployeeIds: number[];
  /** إطفاء تعديل إزاحة الفريق (للمحاكاة والمقارنة فقط؛ الافتراضي مفعَّل) */
  disableTeamDrift?: boolean;
}

export interface DriftEvaluation {
  employeeId: number;
  date: string;
  /** وسيط النافذة الحديثة (null إن لم توجد أي ملاحظة فيها) */
  medianRecent: number | null;
  /** وسيط النافذة السابقة (null إن لم توجد أي ملاحظة فيها) */
  medianPrior: number | null;
  /** shift = medianRecent − medianPrior (null إن نقص أي وسيط) */
  shiftMinutes: number | null;
  /** وسيط إزاحات بقية الموظفين المؤهّلين (0 إن لم يُستخدم) */
  teamDriftMinutes: number;
  /** adjShift = shift − teamDrift (null إن لم يُحكم) */
  adjShiftMinutes: number | null;
  /** zShift = adjShift / SE حيث SE = 1.2533×sigmaP/√nRecent (null إن لم يُحكم) */
  zShift: number | null;
  /** نسبة أيام recent التي قيمتها > medianPrior (0 إن تعذّر حسابها) */
  consistency: number;
  nRecent: number;
  nPrior: number;
  status: DriftStatus;
  /** هل طُبِّقت إزاحة الفريق لهذا الموظف؟ */
  teamDriftUsed: boolean;
}

function uniqueIds(ids: number[]): number[] {
  return [...new Set(ids.filter((id) => Number.isFinite(id)))];
}

/** قيم الموظف داخل نافذة أيام عمل مع الاستبعادات المطلوبة (قيمتها = أول IN بالدقائق) */
function valuesInWindow(
  employeeId: number,
  input: DriftInput,
  windowDates: string[]
): number[] {
  const byDay = input.arrivals.get(employeeId);
  const leave = input.leaveDays.get(employeeId);
  const values: number[] = [];
  for (const day of windowDates) {
    if (input.excludedDays.has(day)) continue;
    if (leave?.has(day)) continue;
    const minutes = byDay?.get(day);
    if (minutes !== undefined && Number.isFinite(minutes)) values.push(minutes);
  }
  return values;
}

/**
 * تقييم «التغيّر الهادئ» لكل موظف نشط عند تاريخ d.
 * recent = آخر RECENT_N أيام عمل منتهية بـ d شاملاً، وprior = الـ PRIOR_N يوم عمل
 * التي قبلها مباشرة (بلا تداخل وبلا أي يوم بعد d).
 */
export function evaluateDrift(input: DriftInput): DriftEvaluation[] {
  const employeeIds = uniqueIds(input.activeEmployeeIds);
  const recentDates = workdaysUpTo(input.date, DRIFT_CONFIG.RECENT_N);
  const priorDates = previousWorkdays(recentDates[0], DRIFT_CONFIG.PRIOR_N);
  const teamMin = driftTeamMin(employeeIds.length);

  interface PerEmployee {
    recent: number[];
    prior: number[];
    medianRecent: number | null;
    medianPrior: number | null;
    shift: number | null;
    sufficient: boolean;
  }

  const perEmployee = new Map<number, PerEmployee>();
  for (const id of employeeIds) {
    const recent = valuesInWindow(id, input, recentDates);
    const prior = valuesInWindow(id, input, priorDates);
    const medianRecent = recent.length > 0 ? median(recent) : null;
    const medianPrior = prior.length > 0 ? median(prior) : null;
    const shift =
      medianRecent !== null && medianPrior !== null ? medianRecent - medianPrior : null;
    const sufficient =
      recent.length >= DRIFT_CONFIG.MIN_RECENT_OBS &&
      prior.length >= DRIFT_CONFIG.MIN_PRIOR_OBS &&
      shift !== null;
    perEmployee.set(id, { recent, prior, medianRecent, medianPrior, shift, sufficient });
  }

  // إزاحات المؤهّلين لإزاحة الفريق (leave-one-out لكل موظف)
  const eligible: Array<{ employeeId: number; shift: number }> = [];
  for (const id of employeeIds) {
    const stats = perEmployee.get(id)!;
    if (stats.sufficient && stats.shift !== null) {
      eligible.push({ employeeId: id, shift: stats.shift });
    }
  }
  const eligibleByShift = [...eligible].sort((a, b) => a.shift - b.shift);
  const eligibleIndex = new Map<number, number>();
  eligibleByShift.forEach((entry, i) => eligibleIndex.set(entry.employeeId, i));
  const sortedShifts = eligibleByShift.map((e) => e.shift);

  return employeeIds.map((employeeId) => {
    const stats = perEmployee.get(employeeId)!;
    const { recent, prior, medianRecent, medianPrior, shift } = stats;

    const consistency =
      recent.length > 0 && medianPrior !== null
        ? recent.filter((v) => v > medianPrior).length / recent.length
        : 0;

    const common = {
      employeeId,
      date: input.date,
      medianRecent,
      medianPrior,
      shiftMinutes: shift,
      consistency,
      nRecent: recent.length,
      nPrior: prior.length,
    };

    if (!stats.sufficient || shift === null || medianPrior === null) {
      return {
        ...common,
        teamDriftMinutes: 0,
        adjShiftMinutes: null,
        zShift: null,
        status: 'INSUFFICIENT_HISTORY' as const,
        teamDriftUsed: false,
      };
    }

    // سيغما النافذة السابقة وخطأ وسيط الحديثة التقديري
    const sigmaP = Math.max(1.4826 * mad(prior), DRIFT_CONFIG.SIGMA_FLOOR_MIN);
    const se = (1.2533 * sigmaP) / Math.sqrt(recent.length);

    let teamDriftMinutes = 0;
    let teamDriftUsed = false;
    if (!input.disableTeamDrift) {
      const idx = eligibleIndex.get(employeeId);
      const othersCount = eligible.length - (idx === undefined ? 0 : 1);
      if (idx !== undefined && othersCount >= teamMin) {
        teamDriftMinutes = medianExcludingIndex(sortedShifts, idx);
        teamDriftUsed = true;
      }
    }

    const adjShiftMinutes = shift - teamDriftMinutes;
    const zShift = adjShiftMinutes / se;

    const status: DriftStatus =
      zShift >= DRIFT_CONFIG.Z_SHIFT &&
      adjShiftMinutes >= DRIFT_CONFIG.MIN_SHIFT_MIN &&
      consistency >= DRIFT_CONFIG.CONSISTENCY_MIN
        ? 'DRIFT_LATE'
        : 'STABLE';

    return {
      ...common,
      teamDriftMinutes,
      adjShiftMinutes,
      zShift,
      status,
      teamDriftUsed,
    };
  });
}

/** اسم بديل واضح لنفس الدالة */
export const evaluateDriftDay = evaluateDrift;
