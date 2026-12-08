// سياسة تصحيح الحضور — دالة أهلية نقية واحدة يطبقها الخادم عند التقديم وعند الاعتماد.
// آمنة للاستيراد من الواجهة (بلا قاعدة بيانات): ثوابت الأسباب + evaluateCorrectionEligibility.

export const CORRECTION_REASON_CATEGORIES = [
  { value: 'FORGOT_SCAN', label: 'نسيت المسح' },
  { value: 'SCREEN_OR_NETWORK_FAILURE', label: 'عطل الشاشة أو الشبكة' },
  { value: 'EXTERNAL_TASK', label: 'مهمة خارجية' },
  { value: 'OTHER', label: 'أخرى' },
] as const;

export type CorrectionReasonCategory = (typeof CORRECTION_REASON_CATEGORIES)[number]['value'];

export type CorrectionListScope = 'PERSONAL' | 'REVIEW';

/**
 * نطاق قائمة طلبات التصحيح: الشخصي (طلبات المستخدم نفسه) افتراضياً لكل دور —
 * بما فيه المدير في صفحته الشخصية. قائمة المراجعة الشاملة للمدير فقط وبطلب صريح.
 */
export function resolveCorrectionListScope(
  isAdmin: boolean,
  scopeParam: string | null | undefined
): CorrectionListScope {
  return isAdmin && scopeParam === 'review' ? 'REVIEW' : 'PERSONAL';
}

export function isCorrectionReasonCategory(value: unknown): value is CorrectionReasonCategory {
  return (
    typeof value === 'string' &&
    (CORRECTION_REASON_CATEGORIES as readonly { value: string }[]).some((c) => c.value === value)
  );
}

export type CorrectionRejectReason =
  | 'DEADLINE_EXCEEDED'
  | 'REST_DAY_NO_RECORDS'
  | 'NO_PROBLEM'
  | 'ALREADY_HAS_REQUEST'
  | 'RETRY_USED'
  | 'MONTHLY_LIMIT_REACHED'
  | 'FUTURE_TIME'
  | 'TOO_EARLY_CHECKIN'
  | 'CHECKIN_CLOSED'
  | 'CHECKOUT_WINDOW_CLOSED'
  | 'OUT_BEFORE_IN'
  | 'TOO_SOON_AFTER_CHECKIN';

export type CorrectionEligibility =
  | { eligible: true }
  | { eligible: false; reason: CorrectionRejectReason; message: string };

export interface CorrectionEligibilityInput {
  now: Date;
  dateKey: string;
  todayKey: string;
  /** أول دخول قائم غير مستبدَل ذلك اليوم */
  firstIn: Date | null;
  /** آخر خروج قائم غير مستبدَل ذلك اليوم */
  lastOut: Date | null;
  /** اليوم الناتج بعد تطبيق المطلوب فوق الموجود */
  resultingIn: Date | null;
  resultingOut: Date | null;
  inRequested: Date | null;
  outRequested: Date | null;
  isWeekend: boolean;
  isOnLeave: boolean;
  hasAnyRecords: boolean;
  /** طلبات معلقة أخرى لنفس اليوم (تُستبعد مراجعة الطلب نفسه عند الاعتماد) */
  pendingOtherCount: number;
  approvedExists: boolean;
  rejectedCount: number;
  /** طلبات هذا الشهر لليوم المطلوب (تُستبعد مراجعة الطلب نفسه عند الاعتماد) */
  monthlyCount: number;
  workStartMinutes: number;
  graceMinutes: number;
  workEndMinutes: number;
  checkInOpensMinutesBefore: number;
  checkOutClosesMinutesAfter: number;
  monthlyLimit: number;
  deadlineDays: number;
}

function fmtMinutes(minutes: number): string {
  const total = Math.round(minutes);
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

function fmtHM(d: Date): string {
  return fmtMinutes(d.getHours() * 60 + d.getMinutes());
}

function minutesOf(d: Date): number {
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}

function dayDiff(todayKey: string, dateKey: string): number {
  const a = Date.parse(`${todayKey}T00:00:00Z`);
  const b = Date.parse(`${dateKey}T00:00:00Z`);
  return Math.round((a - b) / 86400000);
}

function reject(reason: CorrectionRejectReason, message: string): CorrectionEligibility {
  return { eligible: false, reason, message };
}

/**
 * أهلية طلب تصحيح ليوم ما. القواعد بالترتيب:
 * مهلة الأيام ← يوم عطلة/إجازة بلا سجلات ← وجود مشكلة فعلية باليوم ←
 * حظر التكرار (معلّق/معتمد قائم، وإعادة واحدة بعد الرفض) ← الحد الشهري ←
 * أوقات غير مستقبلية وضمن نوافذ التسجيل ← ترتيب الدخول/الخروج الناتج.
 */
export function evaluateCorrectionEligibility(
  input: CorrectionEligibilityInput
): CorrectionEligibility {
  const ageDays = dayDiff(input.todayKey, input.dateKey);
  if (ageDays < 0 || ageDays > input.deadlineDays) {
    return reject(
      'DEADLINE_EXCEEDED',
      `يمكن طلب التصحيح خلال ${input.deadlineDays} أيام من تاريخه فقط (${input.dateKey})`
    );
  }

  if ((input.isWeekend || input.isOnLeave) && !input.hasAnyRecords) {
    return reject(
      'REST_DAY_NO_RECORDS',
      `لا يمكن طلب تصحيح ليوم عطلة أو إجازة بلا سجلات (${input.dateKey})`
    );
  }

  const late = input.firstIn !== null && minutesOf(input.firstIn) > input.workStartMinutes + input.graceMinutes;
  const missingOut =
    input.firstIn !== null &&
    !input.lastOut &&
    (input.dateKey < input.todayKey || minutesOf(input.now) >= input.workEndMinutes);
  if (input.firstIn && !late && !missingOut) {
    return reject(
      'NO_PROBLEM',
      `لا مشكلة في تسجيل يوم ${input.dateKey} — يوجد دخول وخروج ولا تأخير أول دخول`
    );
  }
  if (input.firstIn && input.lastOut && !late) {
    return reject(
      'NO_PROBLEM',
      `لا مشكلة في تسجيل يوم ${input.dateKey} — يوجد دخول وخروج ولا تأخير أول دخول`
    );
  }

  if (input.pendingOtherCount > 0 || input.approvedExists) {
    return reject(
      'ALREADY_HAS_REQUEST',
      `يوجد طلب تصحيح معلّق أو معتمد لهذا اليوم (${input.dateKey}) — لا يمكن طلب آخر`
    );
  }
  if (input.rejectedCount >= 2) {
    return reject(
      'RETRY_USED',
      `استُخدمت إعادة المحاولة بعد الرفض لهذا اليوم (${input.dateKey})`
    );
  }
  if (input.monthlyCount >= input.monthlyLimit) {
    return reject(
      'MONTHLY_LIMIT_REACHED',
      `استُهلك حد طلبات التصحيح هذا الشهر (${input.monthlyLimit})`
    );
  }

  const future = [input.inRequested, input.outRequested].find(
    (d) => d !== null && d.getTime() > input.now.getTime()
  );
  if (future) {
    return reject('FUTURE_TIME', `لا يمكن طلب وقت في المستقبل: ${fmtHM(future)}`);
  }

  const opensMinutes = input.workStartMinutes - input.checkInOpensMinutesBefore;
  const closesMinutes = input.workEndMinutes + input.checkOutClosesMinutesAfter;
  if (input.inRequested) {
    const m = minutesOf(input.inRequested);
    if (m < opensMinutes) {
      return reject(
        'TOO_EARLY_CHECKIN',
        `تسجيل الدخول يفتح الساعة ${fmtMinutes(opensMinutes)} — الوقت المطلوب ${fmtHM(input.inRequested)} قبلها`
      );
    }
    if (m >= input.workEndMinutes) {
      return reject(
        'CHECKIN_CLOSED',
        `انتهت فترة تسجيل الدخول عند الساعة ${fmtMinutes(input.workEndMinutes)} — الوقت المطلوب ${fmtHM(input.inRequested)} بعدها`
      );
    }
  }
  if (input.outRequested && minutesOf(input.outRequested) > closesMinutes) {
    return reject(
      'CHECKOUT_WINDOW_CLOSED',
      `أُغلق تسجيل الانصراف عند الساعة ${fmtMinutes(closesMinutes)} — الوقت المطلوب ${fmtHM(input.outRequested)} بعدها`
    );
  }

  if (input.resultingOut && !input.resultingIn) {
    return reject(
      'OUT_BEFORE_IN',
      `لا يوجد دخول يوم ${input.dateKey} — الخروج ${fmtHM(input.resultingOut)} بلا دخول`
    );
  }
  if (input.resultingIn && input.resultingOut) {
    if (input.resultingOut.getTime() < input.resultingIn.getTime()) {
      return reject(
        'OUT_BEFORE_IN',
        `الخروج ${fmtHM(input.resultingOut)} قبل الدخول ${fmtHM(input.resultingIn)} في اليوم نفسه`
      );
    }
    if (input.resultingOut.getTime() - input.resultingIn.getTime() < 30 * 60000) {
      const earliest = new Date(input.resultingIn.getTime() + 30 * 60000);
      return reject(
        'TOO_SOON_AFTER_CHECKIN',
        `الخروج ${fmtHM(input.resultingOut)} بعد الدخول ${fmtHM(input.resultingIn)} بأقل من 30 دقيقة — أول خروج ممكن ${fmtHM(earliest)}`
      );
    }
  }

  return { eligible: true };
}
