import assert from 'node:assert/strict';
import { selectAttendanceRecordsForDisplay } from './attendance-sorting';

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL - ${name}:`, err);
  }
}

const sample = [
  { id: 4, timestamp: '2026-12-08T10:00:00Z', user: { name: 'أحمد' }, isSuperseded: false },
  { id: 3, timestamp: '2026-12-08T09:00:00Z', user: { name: 'أحمد' }, isSuperseded: true },
  { id: 2, timestamp: '2026-12-08T08:00:00Z', user: { name: 'أحمد' }, isSuperseded: false },
  { id: 1, timestamp: '2026-12-08T07:00:00Z', employee: { name: 'باسم' }, isSuperseded: false },
  { id: 5, timestamp: '2026-12-08T06:00:00Z', employee: { name: 'باسم' }, isSuperseded: false },
];

test('superseded hidden by default, shown when enabled', () => {
  assert.ok(!selectAttendanceRecordsForDisplay(sample).some((r) => r.isSuperseded));
  assert.ok(selectAttendanceRecordsForDisplay(sample, true).some((r) => r.isSuperseded));
});

test('sort employee then timestamp then id; does not mutate input', () => {
  const snapshot = JSON.stringify(sample);
  const hidden = selectAttendanceRecordsForDisplay(sample);
  assert.deepEqual(hidden.map((r) => r.id), [2, 4, 5, 1]);
  const all = selectAttendanceRecordsForDisplay(sample, true);
  assert.deepEqual(all.map((r) => r.id), [2, 3, 4, 5, 1]);
  assert.equal(JSON.stringify(sample), snapshot);
});

test('timestamp tie uses numeric id; invalid timestamps fall back safely', () => {
  const records = [
    { id: 9, timestamp: 'garbage', user: { name: 'same' } },
    { id: 2, timestamp: 'garbage', user: { name: 'same' } },
    { id: 1, timestamp: '2026-12-08T00:00:00Z', user: { name: 'same' } },
  ];
  // timestamp invalid = epoch 0، id numeric tiebreaker، then valid later timestamp
  assert.deepEqual(selectAttendanceRecordsForDisplay(records).map((r) => r.id), [2, 9, 1]);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
