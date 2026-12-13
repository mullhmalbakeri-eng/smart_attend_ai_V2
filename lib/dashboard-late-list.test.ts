import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

// فحص أن لوحة التحكم تعرض عداد المتأخرين وقائمة آخر التسجيلات من recentCheckIns
// (دون المستبدل)، وتعرض التاريخ المعروض مع تنبيه عند اختلافه عن اليوم الفعلي،
// وتتحدث تلقائياً كل 30 ثانية.
// التشغيل: npx tsx lib/dashboard-late-list.test.ts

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

const root = path.resolve(process.cwd());
const page = fs.readFileSync(path.join(root, 'app/dashboard/page.tsx'), 'utf8');
const statsRoute = fs.readFileSync(path.join(root, 'app/api/dashboard/stats/route.ts'), 'utf8');

console.log('\nفحص بطاقة المتأخرين وقائمة التسجيلات في اللوحة');

test('بطاقة عداد المتأخرين من lateToday', () => {
  assert.ok(page.includes('المتأخرون اليوم'), 'غياب بطاقة المتأخرين');
  assert.ok(page.includes('stats?.lateToday'), 'البطاقة لا تقرأ lateToday');
});

test('قائمة آخر التسجيلات من recentCheckIns دون المستبدل', () => {
  assert.ok(page.includes('آخر التسجيلات'), 'غياب قسم آخر التسجيلات');
  assert.ok(page.includes('recentCheckIns'), 'القائمة لا تقرأ recentCheckIns');
  assert.ok(page.includes('!checkIn.isSuperseded'), 'القائمة لا تستبعد المستبدل');
});

test('التاريخ المعروض مع تنبيه عند اختلافه عن اليوم الفعلي', () => {
  assert.ok(page.includes('التاريخ المعروض'), 'غياب سطر التاريخ المعروض');
  assert.ok(page.includes('ليست اليوم الفعلي'), 'غياب تنبيه اختلاف التاريخ');
});

test('تحديث تلقائي كل 30 ثانية', () => {
  assert.ok(page.includes('refreshInterval: 30000'), 'refreshInterval ليس 30000');
  assert.ok(page.includes('dedupingInterval: 0'), 'dedupingInterval يمنع التحديث الدوري');
});

test('رد الإحصائيات يحمل حقل date بمفتاح اليوم المحلي', () => {
  assert.ok(statsRoute.includes('date: formatDateKey(today)'), 'غياب حقل date من رد الإحصائيات');
});

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
