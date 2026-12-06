import {
  formatDateKey,
  isWeekend,
  mad,
  median,
  parseDateKey,
} from './exceptional-day';

// نبض — الطبقة الثانية: إيقاع الموظف الشخصي.
// دالة نقية (بلا Prisma / بلا كتابة في القاعدة): تُحسب من خريطة أوقات الوصول
// الأولى (IN) فقط، وتقارن وصول الموظف اليوم بنمطه الشخصي بعد تعديل أثر الظروف
// المشتركة على الفريق في ذلك اليوم. المعلومة للمدير فقط؛ لا تغيّر حالة الحضور
// الرسمية (ON_TIME/LATE) ولا الإحصائيات.
//
// القيم لا تُقرَّب داخل المنطق — التقريب للعرض فقط.

export const PERSONAL_CONFIG = {
  /** عدد أيام العمل السابقة المستخدمة لخط الأساس */
  WINDOW_WORKDAYS: 40,
  /** الحد الأدنى لملاحظات خط الأساس للحكم */
  MIN_BASELINE_OBS: 10,
  /** أرضية السيغما بالدقائق */
  SIGMA_FLOOR_MIN: 5,
  /** عتبة الانحراف المعياري للحكم "غير معتاد" */
  Z_THRESHOLD: 3,
  /** الحد الأدنى للانحراف المعدَّل بالدقائق للحكم "غير معتاد" */
  MIN_DEVIATION_MIN: 15,
  /** نافذة أيام العمل لتصنيف "التكرار" */
  REPEAT_WINDOW: 5,
  /** الحد الأدنى لمرات UNUSUAL_LATE في النافذة لتصنيف "تكرار" */
  REPEAT_MIN: 2,
  /** داخل النمط إذا |z| <= هذا الحد */
  FAIRNESS_Z: 1.5,
} as const;

export type PersonalStatus =
  | 'UNUSUAL_LATE'
  | 'WITHIN_PATTERN'
  | 'NORMAL'
  | 'INSUFFICIENT_HISTORY'
  | 'EXCEPTIONAL_DAY'
  | 'NO_ARRIVAL';

export interface PersonalRhythmInput {
  /** employeeId → (dateKey yyyy-MM-dd → دقائق من منتصف الليل لأول دخول IN في اليوم) */
  arrivals: Map<number, Map<string, number>>;
  /** أيام استثنائية معتمدة (DayFlag APPROVED) بصيغة yyyy-MM-dd */
  excludedDays: Set<string>;
  /** employeeId → أيام إجازاته المعتمدة بصيغة yyyy-MM-dd */
  leaveDays: Map<number, Set<string>>;
  /** اليوم المراد تقييمه yyyy-MM-dd */
  date: string;
  /** كل الموظفين النشطين (لعدّاد عتبة إزاحة الفريق) */
  activeEmployeeIds: number[];
  /** إطفاء تعديل إزاحة الفريق (للمحاكاة والمقارنة فقط؛ الافتراضي مفعَّل) */
  disableTeamShift?: boolean;
}

export interface PersonalEvaluation {
  employeeId: number;
  date: string;
  /** دقائق الوصول اليوم (null إن لم يصل) */
  arrivalMinutes: number | null;
  /** وسيط خط الأساس الشخصي (null إن لم توجد أي ملاحظة) */
  medianMinutes: number | null;
  /** سيغما الشخصية = max(1.4826×MAD, SIGMA_FLOOR_MIN) (null إن لم توجد ملاحظات) */
  sigmaMinutes: number | null;
  /** dev = arrival − median (وصفي؛ يُحسب متى توفر الطرفان) */
  deviationMinutes: number | null;
  /** وسيط انحرافات بقية الفريق المعدَّل (0 إن لم يُستخدم) */
  teamShiftMinutes: number;
  /** adj = dev − teamShift (null إن لم يُحكم) */
  adjustedMinutes: number | null;
  /** z = adj / sigma (null إن لم يُحكم) */
  z: number | null;
  /** عدد ملاحظات خط الأساس المستخدمة فعلياً */
  baselineN: number;
  status: PersonalStatus;
  /** هل طُبِّقت إزاحة الفريق لهذا الموظف؟ */
  teamShiftUsed: boolean;
}

export interface PersonalRecentSummary {
  employeeId: number;
  /** يوم المرساة كما مُرِّر */
  date: string;
  /** أيام العمل الخمسة الأخيرة (<= date) بتسلسل زمني */
  windowDates: string[];
  /** مرات UNUSUAL_LATE داخل النافذة */
  unusualCount: number;
  unusualDates: string[];
  /** تكرار إذا unusualCount >= REPEAT_MIN */
  repeat: boolean;
  /** تقييم الموظف لكل يوم في النافذة بنفس تسلسل windowDates */
  evaluations: PersonalEvaluation[];
}

/**
 * يبني خريطة الوصول من صفوف حضور خام: يُعتمد أول دخول IN فقط في اليوم
 * (الأصغر زمنياً = أصغر عدد دقائق). صفوف OUT تُتجاهل.
 * تستخدمها طبقة API بعد الاستعلام حتى لا يتسرّب IN ثانٍ إلى الحساب.
 */
export function buildArrivalsFromRows(
  rows: Array<{ employeeId: number; dateKey: string; type: string; minutes: number }>
): Map<number, Map<string, number>> {
  const arrivals = new Map<number, Map<string, number>>();
  for (const row of rows) {
    if (row.type !== 'IN') continue;
    if (!Number.isFinite(row.minutes)) continue;
    let byDay = arrivals.get(row.employeeId);
    if (!byDay) {
      byDay = new Map();
      arrivals.set(row.employeeId, byDay);
    }
    const current = byDay.get(row.dateKey);
    if (current === undefined || row.minutes < current) {
      byDay.set(row.dateKey, row.minutes);
    }
  }
  return arrivals;
}

/** آخر `count` أيام عمل strictly قبل dateKey، بتسلسل زمني تصاعدي (بلا جمعة/سبت) — مُصدَّرة لإعادة الاستخدام (drift) */
export function previousWorkdays(dateKey: string, count: number): string[] {
  const cursor = parseDateKey(dateKey);
  const days: string[] = [];
  while (days.length < count) {
    cursor.setDate(cursor.getDate() - 1);
    const key = formatDateKey(cursor);
    if (!isWeekend(key)) days.push(key);
  }
  return days.reverse();
}

/** آخر `count` أيام عمل حتى dateKey شاملاً (إن كان يوم عمل)، بتصاعدي — مُصدَّرة لإعادة الاستخدام (drift) */
export function workdaysUpTo(dateKey: string, count: number): string[] {
  const cursor = parseDateKey(dateKey);
  const days: string[] = [];
  while (days.length < count) {
    const key = formatDateKey(cursor);
    if (!isWeekend(key)) days.push(key);
    cursor.setDate(cursor.getDate() - 1);
  }
  return days.reverse();
}

function uniqueIds(ids: number[]): number[] {
  return [...new Set(ids.filter((id) => Number.isFinite(id)))];
}

/** وسيط مصفوفة مرتّبة تصاعدياً بعد حذف العنصر عند index (لإزاحة الفريق leave-one-out) — مُصدَّرة لإعادة الاستخدام (drift) */
export function medianExcludingIndex(sortedAsc: number[], index: number): number {
  const n = sortedAsc.length - 1;
  if (n <= 0) return 0;
  const at = (k: number) => sortedAsc[k < index ? k : k + 1];
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? at(mid) : (at(mid - 1) + at(mid)) / 2;
}

interface BaselineStats {
  values: number[];
  medianMinutes: number | null;
  sigmaMinutes: number | null;
}

/**
 * خط الأساس للموظف: آخر WINDOW_WORKDAYS يوم عمل قبل اليوم d فقط
 * (ممنوع استخدام d أو ما بعده إطلاقاً — لا تسرّب زمني)، مع استبعاد
 * عطلة نهاية الأسبوع والأيام الاستثنائية المعتمدة وأيام إجازة الموظف
 * والأيام بلا دخول له.
 */
function baselineFor(
  employeeId: number,
  input: PersonalRhythmInput,
  windowWorkdays: string[]
): BaselineStats {
  const byDay = input.arrivals.get(employeeId);
  const leave = input.leaveDays.get(employeeId);
  const values: number[] = [];
  for (const day of windowWorkdays) {
    if (input.excludedDays.has(day)) continue;
    if (leave?.has(day)) continue;
    const minutes = byDay?.get(day);
    if (minutes !== undefined && Number.isFinite(minutes)) values.push(minutes);
  }
  if (values.length === 0) {
    return { values, medianMinutes: null, sigmaMinutes: null };
  }
  const med = median(values);
  const sigma = Math.max(1.4826 * mad(values), PERSONAL_CONFIG.SIGMA_FLOOR_MIN);
  return { values, medianMinutes: med, sigmaMinutes: sigma };
}

/**
 * تقييم إيقاع كل موظف نشط في يوم واحد d مقابل نمطه الشخصي.
 *
 * أسبقية الحالات: EXCEPTIONAL_DAY (اليوم معتمد استثنائياً) ثم NO_ARRIVAL
 * ثم INSUFFICIENT_HISTORY (خط أساس < MIN_BASELINE_OBS) ثم الحكم المعدَّل
 * بإزاحة الفريق: UNUSUAL_LATE إذا z>=Z_THRESHOLD و adj>=MIN_DEVIATION،
 * وWITHIN_PATTERN إذا |z|<=FAIRNESS_Z، وإلا NORMAL.
 */
export function evaluatePersonalDay(input: PersonalRhythmInput): PersonalEvaluation[] {
  const employeeIds = uniqueIds(input.activeEmployeeIds);
  const windowWorkdays = previousWorkdays(input.date, PERSONAL_CONFIG.WINDOW_WORKDAYS);
  const isExcludedDay = input.excludedDays.has(input.date);

  const baselines = new Map<number, BaselineStats>();
  for (const id of employeeIds) baselines.set(id, baselineFor(id, input, windowWorkdays));

  const arrivalOf = (id: number): number | null => {
    const v = input.arrivals.get(id)?.get(input.date);
    return v !== undefined && Number.isFinite(v) ? v : null;
  };

  // انحرافات المؤهّلين لإزاحة الفريق: خط أساس كافٍ + وصول في d
  const eligible: Array<{ employeeId: number; deviation: number }> = [];
  if (!isExcludedDay) {
    for (const id of employeeIds) {
      const base = baselines.get(id)!;
      const arrival = arrivalOf(id);
      if (arrival === null || base.medianMinutes === null) continue;
      if (base.values.length < PERSONAL_CONFIG.MIN_BASELINE_OBS) continue;
      eligible.push({ employeeId: id, deviation: arrival - base.medianMinutes });
    }
  }
  const eligibleByDev = [...eligible].sort((a, b) => a.deviation - b.deviation);
  const eligibleIndex = new Map<number, number>();
  eligibleByDev.forEach((entry, i) => eligibleIndex.set(entry.employeeId, i));
  const sortedDevs = eligibleByDev.map((e) => e.deviation);
  const teamThreshold = Math.max(5, Math.ceil(0.3 * employeeIds.length));

  return employeeIds.map((employeeId) => {
    const base = baselines.get(employeeId)!;
    const arrivalMinutes = arrivalOf(employeeId);
    const deviationMinutes =
      arrivalMinutes !== null && base.medianMinutes !== null
        ? arrivalMinutes - base.medianMinutes
        : null;

    const common = {
      employeeId,
      date: input.date,
      arrivalMinutes,
      medianMinutes: base.medianMinutes,
      sigmaMinutes: base.sigmaMinutes,
      deviationMinutes,
      baselineN: base.values.length,
    };

    if (isExcludedDay) {
      return {
        ...common,
        teamShiftMinutes: 0,
        adjustedMinutes: null,
        z: null,
        status: 'EXCEPTIONAL_DAY' as const,
        teamShiftUsed: false,
      };
    }

    if (arrivalMinutes === null) {
      return {
        ...common,
        teamShiftMinutes: 0,
        adjustedMinutes: null,
        z: null,
        status: 'NO_ARRIVAL' as const,
        teamShiftUsed: false,
      };
    }

    // وصل فعلاً لكن خط الأساس قاصر (بما فيه فارغ تماماً بلا وسيط) → تاريخ غير كافٍ، لا "بلا وصول"
    if (
      base.values.length < PERSONAL_CONFIG.MIN_BASELINE_OBS ||
      base.medianMinutes === null ||
      base.sigmaMinutes === null
    ) {
      return {
        ...common,
        teamShiftMinutes: 0,
        adjustedMinutes: null,
        z: null,
        status: 'INSUFFICIENT_HISTORY' as const,
        teamShiftUsed: false,
      };
    }

    // إزاحة الفريق: وسيط انحرافات بقية الموظفين المؤهّلين (j≠e)
    let teamShiftMinutes = 0;
    let teamShiftUsed = false;
    if (!input.disableTeamShift) {
      const idx = eligibleIndex.get(employeeId);
      const othersCount = eligible.length - (idx === undefined ? 0 : 1);
      if (idx !== undefined && othersCount >= teamThreshold) {
        teamShiftMinutes = medianExcludingIndex(sortedDevs, idx);
        teamShiftUsed = true;
      }
    }

    // بعد حراس الوصول/الوسيط أعلاه: الطرفان موجودان حتماً هنا
    const adjustedMinutes = arrivalMinutes - base.medianMinutes! - teamShiftMinutes;
    const z = adjustedMinutes / base.sigmaMinutes!;

    let status: PersonalStatus;
    if (z >= PERSONAL_CONFIG.Z_THRESHOLD && adjustedMinutes >= PERSONAL_CONFIG.MIN_DEVIATION_MIN) {
      status = 'UNUSUAL_LATE';
    } else if (Math.abs(z) <= PERSONAL_CONFIG.FAIRNESS_Z) {
      status = 'WITHIN_PATTERN';
    } else {
      status = 'NORMAL';
    }

    return {
      ...common,
      teamShiftMinutes,
      adjustedMinutes,
      z,
      status,
      teamShiftUsed,
    };
  });
}

/** اسم بديل واضح لنفس الدالة */
export const evaluatePersonalRhythm = evaluatePersonalDay;

/**
 * يقيّم آخر REPEAT_WINDOW أيام عمل حتى date شاملاً، ويعيد لكل موظف
 * عدد مرات UNUSUAL_LATE داخل النافذة، ويصنّفه "تكرار" إذا بلغ REPEAT_MIN.
 */
export function evaluateRecent(input: PersonalRhythmInput): PersonalRecentSummary[] {
  const employeeIds = uniqueIds(input.activeEmployeeIds);
  const windowDates = workdaysUpTo(input.date, PERSONAL_CONFIG.REPEAT_WINDOW);

  const byDay = windowDates.map((day) => evaluatePersonalDay({ ...input, date: day }));

  return employeeIds.map((employeeId) => {
    const evaluations = byDay.map(
      (dayEvals) => dayEvals.find((e) => e.employeeId === employeeId)!
    );
    const unusualDates = evaluations
      .filter((e) => e.status === 'UNUSUAL_LATE')
      .map((e) => e.date);
    return {
      employeeId,
      date: input.date,
      windowDates,
      unusualCount: unusualDates.length,
      unusualDates,
      repeat: unusualDates.length >= PERSONAL_CONFIG.REPEAT_MIN,
      evaluations,
    };
  });
}
