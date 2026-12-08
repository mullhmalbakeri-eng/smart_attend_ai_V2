import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const routes = [
  'app/api/dashboard/stats/route.ts',
  'app/api/attendance/stats/route.ts',
];

for (const route of routes) {
  const source = readFileSync(join(process.cwd(), route), 'utf8');
  const checks = [
    ['session', source.includes('const session = sessionToken ? await verifySession(sessionToken) : null;')],
    ['unauthenticated', source.includes('status: 401')],
    ['admin check', source.includes("session.role?.toUpperCase() === 'ADMIN'")],
    ['forbidden', source.includes('if (!isAdminSession)') && source.includes('status: 403')],
  ] as const;
  for (const [name, passed] of checks) {
    assert.ok(passed, `${route} missing ${name}`);
  }
}

console.log('company stats admin-only tests passed');
