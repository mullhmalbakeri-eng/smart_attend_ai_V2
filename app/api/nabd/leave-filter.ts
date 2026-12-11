import { formatDateKey } from '../../../lib/nabd/exceptional-day';

// استبعاد على مستوى المسار (قبل الحساب النقي في lib/nabd): الموظف الذي تغطيه
// إجازة معتمدة في اليوم المُقيَّم لا يُقيَّم في ذلك اليوم لا في إيقاع الموظف
// ولا في الملاحظات المبكرة (drift). لا تُغيَّر أي دالة في lib/nabd.

export interface LeavePeriod {
  employeeId: number;
  startDate: Date;
  endDate: Date;
  status?: string | null;
}

/** معرّفات الموظفين الذين تغطّيهم إجازة معتمدة يوم dateKey (yyyy-MM-dd) */
export function approvedLeaveIdsOnDate(dateKey: string, leaves: LeavePeriod[]): Set<number> {
  const onLeave = new Set<number>();
  for (const leave of leaves) {
    if (leave.status != null && leave.status !== 'APPROVED') continue;
    const cursor = new Date(leave.startDate);
    cursor.setHours(0, 0, 0, 0);
    const last = new Date(leave.endDate);
    last.setHours(0, 0, 0, 0);
    let guard = 0;
    while (cursor <= last && guard < 400) {
      if (formatDateKey(cursor) === dateKey) {
        onLeave.add(leave.employeeId);
        break;
      }
      cursor.setDate(cursor.getDate() + 1);
      guard++;
    }
  }
  return onLeave;
}

/** قائمة الموظفين النشطين بعد حذف من هو في إجازة معتمدة ذلك اليوم */
export function activeIdsExcludingLeave(ids: number[], onLeave: Set<number>): number[] {
  return ids.filter((id) => !onLeave.has(id));
}

/** حذف صفوف اليوم المُقيَّم للمجازين فقط — تبقى بقية أيامهم في خط الأساس */
export function attendanceRowsExcludingLeaveDay<T extends { employeeId: number; timestamp: Date }>(
  rows: T[],
  dateKey: string,
  onLeave: Set<number>
): T[] {
  if (onLeave.size === 0) return rows;
  return rows.filter(
    (row) => !(onLeave.has(row.employeeId) && formatDateKey(row.timestamp) === dateKey)
  );
}
