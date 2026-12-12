export interface AttendanceSortableRecord {
  id: number;
  timestamp: string;
  employee?: { name?: string };
  user?: { name?: string };
  isSuperseded?: boolean;
}

export function attendanceEmployeeName(record: AttendanceSortableRecord): string {
  return (record.employee?.name || record.user?.name || '').trim();
}

function timestampMs(record: AttendanceSortableRecord): number {
  const ms = new Date(record.timestamp).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/** فلترة السجلات المستبدلة (مخفية افتراضياً) + ترتيب بالموظف ثم الوقت. */
export function selectAttendanceRecordsForDisplay<T extends AttendanceSortableRecord>(
  records: T[],
  showSuperseded = false
): T[] {
  return records
    .filter((record) => showSuperseded || !record.isSuperseded)
    .sort((a, b) => {
      const employeeCompare = attendanceEmployeeName(a).localeCompare(
        attendanceEmployeeName(b),
        'ar',
        { sensitivity: 'base' }
      );
      if (employeeCompare !== 0) return employeeCompare;
      const timeCompare = timestampMs(a) - timestampMs(b);
      if (timeCompare !== 0) return timeCompare;
      return a.id - b.id;
    });
}
