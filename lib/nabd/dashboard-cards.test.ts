import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

// فحص حضور بطاقات نبض الثلاث في صفحة لوحة تحكم المدير (مصدر الصفحة نفسها).
// يفشل إن غابت أي بطاقة من الاستيراد أو من رندر الصفحة، أو إن غابت حالة
// الخطأ/إعادة المحاولة من مكوّناتها. التشغيل: npx tsx lib/nabd/dashboard-cards.test.ts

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
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const dashboardPage = read('app/dashboard/page.tsx');
const components = {
  NabdPulseCard: read('app/dashboard/components/NabdPulseCard.tsx'),
  NabdRhythmCard: read('app/dashboard/components/NabdRhythmCard.tsx'),
  NabdDriftCard: read('app/dashboard/components/NabdDriftCard.tsx'),
} as const;

console.log('\nفحص بطاقات نبض في لوحة المدير');

for (const name of Object.keys(components) as Array<keyof typeof components>) {
  test(`البطاقة ${name} مستوردة ومُصيّرة في صفحة اللوحة`, () => {
    assert.ok(dashboardPage.includes(`import ${name} from`), `${name} غير مستورد`);
    assert.ok(dashboardPage.includes(`<${name} />`), `${name} غير مُصيّر في الصفحة`);
  });
  test(`البطاقة ${name} تعرض خطأ مع إعادة محاولة عند فشل الطلب`, () => {
    assert.ok(components[name].includes('إعادة المحاولة'), `${name} بلا زر إعادة محاولة`);
    assert.ok(components[name].includes('loadError'), `${name} بلا حالة خطأ تحميل`);
  });
}

console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exit(1);
