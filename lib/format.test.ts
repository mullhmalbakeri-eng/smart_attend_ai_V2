import assert from 'node:assert/strict';
import {
  formatArabicDate,
  formatArabicDateShort,
  formatArabicDayMonth,
  formatClockTime,
  formatDateTimeArabic,
  formatDurationMinutes,
  formatNumber,
} from './format';

// اختبارات التنسيق الموحد — بلا قاعدة بيانات.
// التشغيل: npx tsx lib/format.test.ts

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log('\nاختبارات التنسيق الموحد (lib/format)');

test('المدة: أقل من ساعة بالدقائق فقط وبقواعد المفرد/المثنى/الجمع', () => {
  assert.equal(formatDurationMinutes(0), '0 دقيقة');
  assert.equal(formatDurationMinutes(1), 'دقيقة واحدة');
  assert.equal(formatDurationMinutes(2), 'دقيقتان');
  assert.equal(formatDurationMinutes(5), '5 دقائق');
  assert.equal(formatDurationMinutes(10), '10 دقائق');
  assert.equal(formatDurationMinutes(11), '11 دقيقة');
  assert.equal(formatDurationMinutes(59), '59 دقيقة');
});

test('المدة: ساعات ودقائق معاً', () => {
  assert.equal(formatDurationMinutes(60), 'ساعة واحدة');
  assert.equal(formatDurationMinutes(61), 'ساعة واحدة ودقيقة واحدة');
  assert.equal(formatDurationMinutes(62), 'ساعة واحدة ودقيقتان');
  assert.equal(formatDurationMinutes(65), 'ساعة واحدة و5 دقائق');
  assert.equal(formatDurationMinutes(120), 'ساعتان');
  assert.equal(formatDurationMinutes(125), 'ساعتان و5 دقائق');
  assert.equal(formatDurationMinutes(180), '3 ساعات');
  assert.equal(formatDurationMinutes(303), '5 ساعات و3 دقائق');
  assert.equal(formatDurationMinutes(660), '11 ساعة');
  assert.equal(formatDurationMinutes(661), '11 ساعة ودقيقة واحدة');
  assert.equal(formatDurationMinutes(671), '11 ساعة و11 دقيقة');
});

test('المدة: تقريب الكسور والسالب وغير المحدد', () => {
  assert.equal(formatDurationMinutes(89.6), 'ساعة واحدة و30 دقيقة');
  assert.equal(formatDurationMinutes(29.4), '29 دقيقة');
  assert.equal(formatDurationMinutes(-5), '−5 دقائق');
  assert.equal(formatDurationMinutes(Number.NaN), '0 دقيقة');
});

test('التاريخ العربي بأرقام لاتينية موحدة', () => {
  assert.equal(formatArabicDayMonth('2026-11-08'), 'الأحد 8 نوفمبر');
  const full = formatArabicDate('2026-11-08');
  assert.ok(full.includes('الأحد') && full.includes('8') && full.includes('نوفمبر') && full.includes('2026'), full);
  assert.ok(!/[٠-٩]/.test(full), `لا أرقام عربية مشرقية: ${full}`);
  assert.equal(formatArabicDateShort('2026-11-08'), '08/11/2026');
  assert.equal(formatArabicDateShort(new Date(2026, 0, 5)), '05/01/2026');
});

test('الوقت والتاريخ والوقت معاً بأرقام لاتينية', () => {
  const d = new Date(2026, 10, 8, 17, 5, 3);
  const clock = formatClockTime(d);
  assert.ok(/^\d{1,2}:05:03/.test(clock), clock);
  assert.ok(!/[٠-٩]/.test(clock), clock);
  const dateTime = formatDateTimeArabic(d);
  assert.ok(dateTime.includes('08/11/2026') && dateTime.includes('05:03'), dateTime);
});

test('الأرقام بفواصل آلاف وأرقام لاتينية', () => {
  assert.equal(formatNumber(25), '25');
  assert.equal(formatNumber(12345), '12,345');
  assert.equal(formatNumber(0), '0');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
