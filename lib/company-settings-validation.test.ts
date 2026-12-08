import assert from 'node:assert/strict';
import {
  GRACE_PERIOD_MINUTES_MAX,
  GRACE_PERIOD_MINUTES_MIN,
  isEndTimeAfterStart,
  isValidTimeHHMM,
  timeHHMMToMinutes,
  validateIntegerInRange,
} from './company-settings-validation';

// اختبارات حدود إعدادات الشركة — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/company-settings-validation.test.ts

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

test('grace period 0..120 inclusive', () => {
  assert.equal(GRACE_PERIOD_MINUTES_MIN, 0);
  assert.equal(GRACE_PERIOD_MINUTES_MAX, 120);
  assert.deepEqual(validateIntegerInRange(0, 0, 120, 'grace'), { ok: true, value: 0 });
  assert.deepEqual(validateIntegerInRange(120, 0, 120, 'grace'), { ok: true, value: 120 });
  assert.equal(validateIntegerInRange(121, 0, 120, 'grace').ok, false);
  assert.equal(validateIntegerInRange(-1, 0, 120, 'grace').ok, false);
});

test('integer rejects NaN/Infinity/floats/strings garbage/booleans/empty', () => {
  for (const bad of [NaN, Infinity, -Infinity, 1.5, 'abc', '', null, undefined, true, {}, [], '1.2']) {
    assert.equal(validateIntegerInRange(bad, 0, 120, 'n').ok, false, String(bad));
  }
  assert.deepEqual(validateIntegerInRange('5', 0, 120, 'n'), { ok: true, value: 5 });
});

test('numeric other fields have integer + range checks', () => {
  assert.equal(validateIntegerInRange(1441, 0, 1440, 'checkIn').ok, false);
  assert.equal(validateIntegerInRange(367, 0, 366, 'correction').ok, false);
  assert.equal(validateIntegerInRange(1, 1, 1440, 'qr').ok, true);
});

test('time HH:MM strict', () => {
  assert.ok(isValidTimeHHMM('09:00'));
  assert.ok(isValidTimeHHMM('23:59'));
  assert.ok(isValidTimeHHMM('00:00'));
  assert.ok(!isValidTimeHHMM('9:00'));
  assert.ok(!isValidTimeHHMM('24:00'));
  assert.ok(!isValidTimeHHMM('09:60'));
  assert.ok(!isValidTimeHHMM('9am'));
  assert.ok(!isValidTimeHHMM(''));
  assert.equal(timeHHMMToMinutes('09:15'), 555);
});

test('end must be after start', () => {
  assert.ok(isEndTimeAfterStart('09:00', '17:00'));
  assert.ok(!isEndTimeAfterStart('17:00', '09:00'));
  assert.ok(!isEndTimeAfterStart('09:00', '09:00'));
  assert.ok(!isEndTimeAfterStart('9am', '17:00'));
  assert.ok(!isEndTimeAfterStart('09:00', '17:60'));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
