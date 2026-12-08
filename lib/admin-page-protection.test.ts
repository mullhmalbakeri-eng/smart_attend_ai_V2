import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const proxySource = readFileSync(join(process.cwd(), 'proxy.ts'), 'utf8');
const adminOnlyBlock = proxySource.slice(
  proxySource.indexOf('const ADMIN_ONLY_DASHBOARD_PATHS'),
  proxySource.indexOf('const PUBLIC_API_PATHS')
);

const requiredAdminOnlyPages = [
  '/dashboard/users',
  '/dashboard/settings',
  '/dashboard/live-monitor',
  '/dashboard/reports',
  '/dashboard/employees',
  '/dashboard/departments',
  '/dashboard/attendance',
  '/dashboard/qr-generation',
];

for (const path of requiredAdminOnlyPages) {
  assert.ok(adminOnlyBlock.includes(`'${path}'`), `${path} missing`);
}

assert.ok(proxySource.includes('if (isAdminOnlyPath && !isAdmin(session))'));
assert.ok(proxySource.includes("const scanUrl = new URL('/dashboard/scan', request.url);"));
assert.ok(proxySource.includes('if (!session)'));

// المسارات الحيوية للموظف لا تُحظر
for (const employeePage of ['/dashboard/scan', '/dashboard/leaves', '/dashboard/change-password']) {
  assert.ok(!adminOnlyBlock.includes(`'${employeePage}'`), `${employeePage} wrongly admin-only in list`);
}

console.log('admin page protection tests passed');
