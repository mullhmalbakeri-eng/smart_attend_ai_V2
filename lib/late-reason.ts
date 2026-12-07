// أسباب التأخير الاختيارية (بلا نص حر) — قيم enum مطابقة لمخطط Prisma.

export const LATE_REASONS = ['TRAFFIC', 'WEATHER', 'TRANSPORT', 'PERSONAL'] as const;

export type LateReason = (typeof LATE_REASONS)[number];

export const LATE_REASON_OPTIONS: Array<{ value: LateReason; label: string }> = [
  { value: 'TRAFFIC', label: 'زحمة' },
  { value: 'WEATHER', label: 'طقس' },
  { value: 'TRANSPORT', label: 'مواصلات' },
  { value: 'PERSONAL', label: 'ظرف شخصي' },
];

export function isLateReason(value: unknown): value is LateReason {
  return typeof value === 'string' && (LATE_REASONS as readonly string[]).includes(value);
}

export function lateReasonLabel(value: string | null | undefined): string {
  const found = LATE_REASON_OPTIONS.find((option) => option.value === value);
  return found ? found.label : 'بدون سبب';
}
