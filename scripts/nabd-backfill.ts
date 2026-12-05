import { PrismaClient } from '@prisma/client';
import { formatDateKey, isWeekend, computeMinSample, evaluateDay } from '../lib/nabd/exceptional-day';
import { getActiveEmployeeCount } from '../lib/nabd/exceptional-day';

const prisma = new PrismaClient();

function tsLess(a: Date, b: Date): boolean {
  return a.getTime() < b.getTime();
}

function padLeft(s: string, len: number): string {
  return s.padStart(len);
}

async function main() {
  // Fetch all IN attendance rows (entire dev.db)
  const rows = await prisma.attendance.findMany({
    where: { type: 'IN' },
    select: { employeeId: true, timestamp: true },
  });

  // Group by date (yyyy-MM-dd), skip weekends, keep per-employee earliest timestamp
  type DayData = {
    employeeIds: Set<number>;
    timestamps: Map<number, Date>;
  };
  const byDay = new Map<string, DayData>();

  for (const row of rows) {
    const d = formatDateKey(row.timestamp);
    if (isWeekend(d)) continue;
    let day = byDay.get(d);
    if (!day) {
      day = { employeeIds: new Set(), timestamps: new Map() };
      byDay.set(d, day);
    }
    day.employeeIds.add(row.employeeId);
    if (!day.timestamps.has(row.employeeId) || tsLess(row.timestamp, day.timestamps.get(row.employeeId)!)) {
      day.timestamps.set(row.employeeId, row.timestamp);
    }
  }

  // Active employee count
  const activeCount = await getActiveEmployeeCount();

  // Attendance settings for late computation (inline, same logic as attendance-logic)
  const settings = await prisma.companySettings.findFirst();
  const workStart = settings?.workStartTime ?? '09:00';
  const grace = settings?.gracePeriodMinutes ?? 15;

  function isLateIN(ts: Date, start: string, graceNum: number): boolean {
    const [sh, sm] = start.split(':').map(Number);
    const workStartMs = new Date(ts);
    workStartMs.setHours(sh, sm + graceNum, 0, 0);
    return ts > workStartMs;
  }

  // Evaluate each day
  const results = [];

  for (const [dateKey, day] of byDay.entries()) {
    const scannedCount = day.employeeIds.size;
    if (scannedCount === 0) continue;

    let lateCount = 0;
    for (const ts of day.timestamps.values()) {
      if (isLateIN(ts, workStart, grace)) lateCount++;
    }

    const lateRatio = scannedCount > 0 ? lateCount / scannedCount : 0;
    const minSample = computeMinSample(activeCount);
    const sampleOk = scannedCount >= minSample;

    // History ratios empty => FIXED threshold (as in pure function when history < 14)
    const historyRatios: number[] = [];

    const evaluation = evaluateDay(
      { date: dateKey, scannedCount, lateCount },
      { activeEmployees: activeCount, historyRatios }
    );

    results.push({
      date: dateKey,
      scannedCount,
      lateCount,
      lateRatio: Number(lateRatio.toFixed(4)),
      threshold: evaluation.threshold,
      rule: evaluation.rule,
      suggest: evaluation.suggest,
      reason: evaluation.reason,
    });
  }

  // Print table (no template literals)
  const header = 'Date         | Scanned | Late | Ratio   | Threshold | Rule   | Suggest | Reason';
  const sep = '-------------|---------|------|---------|-----------|--------|---------|--------';
  console.log('\n=== Nabd Backfill (dry-run, read-only) ===');
  console.log(header);
  console.log(sep);
  for (const r of results.sort((a, b) => a.date.localeCompare(b.date))) {
    const suggestStr = r.suggest ? 'Yes' : 'No';
    const line =
      r.date +
      ' | ' +
      String(r.scannedCount).padEnd(7) +
      ' | ' +
      String(r.lateCount).padEnd(4) +
      ' | ' +
      String((r.lateRatio * 100).toFixed(1).padEnd(6)) +
      '%' +
      ' | ' +
      String(r.threshold.toFixed(2)).padEnd(9) +
      ' | ' +
      r.rule.padEnd(6) +
      ' | ' +
      suggestStr.padEnd(7) +
      ' | ' +
      r.reason;
    console.log(line);
  }
  const totalLine = '\nTotal days evaluated: ' + results.length;
  console.log(totalLine);
  console.log(
    '(No records were written to the database. No notifications were sent.)'
  );

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('Backfill error:', err);
  process.exit(1);
});
