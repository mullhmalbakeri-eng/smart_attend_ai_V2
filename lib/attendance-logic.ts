import { prisma } from './prisma';

// منطق موحّد لحساب حالة الحضور (LATE / EARLY_LEAVE) اعتماداً على CompanySettings
// — نفس منطق scan، ويُستخدم scan والإحصائيات والتقارير.

export interface AttendanceSettings {
  workStartTime: string;
  workEndTime: string;
  gracePeriodMinutes: number;
  /** الدخول يفتح قبل بداية الدوام بهذا القدر (دقائق) — افتراضي 60 */
  checkInOpensMinutesBefore?: number;
  /** الخروج يُغلق بعد نهاية الدوام بهذا القدر (دقائق) — افتراضي 240 */
  checkOutClosesMinutesAfter?: number;
  /** السماح بالانصراف المبكر مع تأكيد صريح من الموظف — افتراضي true */
  allowEarlyLeave?: boolean;
  /** حد طلبات التصحيح شهرياً — افتراضي 3 */
  correctionMonthlyLimit?: number;
  /** مهلة تقديم طلب التصحيح بالأيام — افتراضي 3 */
  correctionDeadlineDays?: number;
}

export type AttendanceStatus = 'ON_TIME' | 'LATE' | 'EARLY_LEAVE';

// قيم افتراضية مطابقة لمنطق scan القديم عند غياب إعدادات الشركة
const DEFAULT_SETTINGS: AttendanceSettings = {
  workStartTime: '09:00',
  workEndTime: '17:00',
  gracePeriodMinutes: 5,
  checkInOpensMinutesBefore: 60,
  checkOutClosesMinutesAfter: 240,
  allowEarlyLeave: true,
  correctionMonthlyLimit: 3,
  correctionDeadlineDays: 3,
};

function parseTime(value: string | null | undefined, fallback: [number, number]): [number, number] {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? '');
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return fallback;
  return [hours, minutes];
}

export async function getAttendanceSettings(): Promise<AttendanceSettings> {
  const settings = await prisma.companySettings.findFirst();
  if (!settings) return { ...DEFAULT_SETTINGS };
  return {
    workStartTime: settings.workStartTime || DEFAULT_SETTINGS.workStartTime,
    workEndTime: settings.workEndTime || DEFAULT_SETTINGS.workEndTime,
    gracePeriodMinutes: settings.gracePeriodMinutes ?? DEFAULT_SETTINGS.gracePeriodMinutes,
    checkInOpensMinutesBefore:
      settings.checkInOpensMinutesBefore ?? DEFAULT_SETTINGS.checkInOpensMinutesBefore,
    checkOutClosesMinutesAfter:
      settings.checkOutClosesMinutesAfter ?? DEFAULT_SETTINGS.checkOutClosesMinutesAfter,
    allowEarlyLeave: settings.allowEarlyLeave ?? DEFAULT_SETTINGS.allowEarlyLeave,
    correctionMonthlyLimit:
      settings.correctionMonthlyLimit ?? DEFAULT_SETTINGS.correctionMonthlyLimit,
    correctionDeadlineDays:
      settings.correctionDeadlineDays ?? DEFAULT_SETTINGS.correctionDeadlineDays,
  };
}

/**
 * حساب حالة الحضور لسجل واحد.
 * IN  : LATE إذا تجاوز وقت الدخول (workStartTime + gracePeriodMinutes).
 * OUT : EARLY_LEAVE إذا كان الخروج قبل workEndTime، وإلا ON_TIME.
 */
export function computeAttendanceStatus(
  type: string,
  time: Date,
  settings: AttendanceSettings
): AttendanceStatus {
  const at = new Date(time);

  if (type === 'OUT') {
    const [endHour, endMinute] = parseTime(settings.workEndTime, [17, 0]);
    const workEnd = new Date(at);
    workEnd.setHours(endHour, endMinute, 0, 0);
    return at < workEnd ? 'EARLY_LEAVE' : 'ON_TIME';
  }

  const [startHour, startMinute] = parseTime(settings.workStartTime, [9, 0]);
  const workStart = new Date(at);
  workStart.setHours(startHour, startMinute + settings.gracePeriodMinutes, 0, 0);
  return at > workStart ? 'LATE' : 'ON_TIME';
}
