import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  activeIdsExcludingLeave,
  approvedLeaveIdsOnDate,
  attendanceRowsExcludingLeaveDay,
  type LeavePeriod,
} from './leave-filter';

// التشغيل: npx tsx app/api/nabd/leave-filter.test.ts
// الاستبعاد يتم في المسار فقط — لا تغيير في lib/nabd.

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${error instanceof Error ? error.message : String(error)}`);
  }
}

const day = (d: number) => new Date(2026, 11, d, 0, 0, 0);
const date = '2026-12-11';

async function main() {
  const leaves: LeavePeriod[] = [
    { employeeId: 1, startDate: day(10), endDate: day(12), status: 'APPROVED' },
    { employeeId: 2, startDate: day(1), endDate: day(9), status: 'APPROVED' },
    { employeeId: 3, startDate: day(11), endDate: day(11), status: 'PENDING' },
    { employeeId: 4, startDate: day(11), endDate: day(11), status: 'APPROVED' },
    { employeeId: 5, startDate: day(12), endDate: day(13), status: 'APPROVED' },
  ];

  await test('فقط الإجازات المعتمدة التي تغطي اليوم المُقيَّم تُستبعد', () => {
    const onLeave = approvedLeaveIdsOnDate(date, leaves);
    assert.deepEqual([...onLeave].sort((a, b) => a - b), [1, 4]);
  });

  await test('الموظف المجاز يُحذف من قائمة المُقيَّمين', () => {
    const active = activeIdsExcludingLeave([1, 2, 3, 4, 5], approvedLeaveIdsOnDate(date, leaves));
    assert.deepEqual(active, [2, 3, 5]);
  });

  await test('صف اليوم المُقيَّم يُحذف للمجاز فقط، وتظل أيامه الأخرى في خط الأساس', () => {
    const rows = [
      { employeeId: 1, timestamp: day(11) },
      { employeeId: 1, timestamp: day(10) },
      { employeeId: 2, timestamp: day(11) },
    ];
    const kept = attendanceRowsExcludingLeaveDay(rows, date, approvedLeaveIdsOnDate(date, leaves));
    assert.deepEqual(kept, [rows[1], rows[2]]);
  });

  await test('مسارا إيقاع الموظف والملاحظات المبكرة يستخدمان الاستبعاد قبل الحساب', () => {
    const root = process.cwd();
    for (const rel of [
      'app/api/nabd/personal/route.ts',
      'app/api/nabd/drift/route.ts',
    ]) {
      const src = readFileSync(join(root, rel), 'utf8');
      assert.ok(src.includes("from '../leave-filter'"), `${rel}: لا يستورد leave-filter`);
      assert.ok(src.includes('approvedLeaveIdsOnDate(date, approvedLeaves)'), `${rel}: لا يحسب المجازين`);
      assert.ok(src.includes('activeIdsExcludingLeave(employees.map((e) => e.id), onLeaveToday)'), `${rel}: لا يستبعد القائمة`);
      assert.ok(src.includes('attendanceRowsExcludingLeaveDay(baselineRows, date, onLeaveToday)'), `${rel}: لا يستبعد صفوف اليوم`);
      assert.ok(src.includes('visibleBaselineRows.map'), `${rel}: الوصول مبني على الصفوف المُصفّاة`);
    }
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

void main();
