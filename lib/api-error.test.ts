import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { apiServerError, GENERIC_API_ERROR } from './api-error';

// التشغيل: npx tsx lib/api-error.test.ts
// يختبر أن ردود /api لا تحمل تفاصيل داخلية، وأن التفاصيل تُنشر في console.error فقط.

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failed++;
      console.error(`  ✗ ${name}`);
      console.error(`    ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
}

async function main() {
  const secret = 'SECRET_TABLE_NAME /prisma/dev.db stack trace at route.ts:99';
  const error = new Error(secret);
  const logs: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => { logs.push(args.map((a) => String(a)).join(' ')); };
  let response: Response;
  try {
    response = apiServerError('اختبار:', error);
  } finally {
    console.error = originalError;
  }
  const body = await response.text();

  await test('الرد عام ولا يحتوي رسالة الخطأ الداخلية', () => {
    assert.equal(response.status, 500);
    assert.deepEqual(JSON.parse(body), { error: GENERIC_API_ERROR });
    assert.ok(!body.includes(secret));
    assert.ok(!body.includes('stack'));
    assert.ok(!body.includes('dev.db'));
    assert.ok(!('details' in JSON.parse(body)));
  });

  await test('التفاصيل الكاملة تصل إلى console.error على الخادم فقط', () => {
    assert.ok(logs.join('\n').includes(secret));
    assert.ok(logs.join('\n').includes('اختبار:'));
  });

  await test('رسالة مخصّصة تبقى عامة أيضاً', async () => {
    const logs2: string[] = [];
    console.error = (...args: unknown[]) => { logs2.push(args.map((a) => String(a)).join(' ')); };
    let res: Response;
    try {
      res = apiServerError('اختبار2:', error, { message: 'خطأ في الاتصال بقاعدة البيانات', status: 500 });
    } finally {
      console.error = originalError;
    }
    const text = await res.text();
    assert.deepEqual(JSON.parse(text), { error: 'خطأ في الاتصال بقاعدة البيانات' });
    assert.ok(!text.includes(secret));
    assert.ok(logs2.join('\n').includes(secret));
  });

  await test('لا مسار من مسارات /api يُرجع error.message أو details في الرد', () => {
    const apiDir = join(process.cwd(), 'app', 'api');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts')) files.push(full);
      }
    };
    walk(apiDir);
    assert.ok(files.length > 0);
    const forbidden = [
      /error\s*:\s*(?:err|error|e)\.message/,
      /details\s*:\s*(?:message|error instanceof|(?:err|error|e)\.message)/,
    ];
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const pattern of forbidden) {
        if (pattern.test(source)) offenders.push(file.replace(process.cwd() + '\\', '') + ' → ' + pattern.source);
      }
    }
    assert.deepEqual(offenders, []);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

void main();
