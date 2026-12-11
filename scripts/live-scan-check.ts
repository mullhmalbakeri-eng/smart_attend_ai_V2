import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { signSession } from '../lib/auth';
import { generateLiveMonitorToken, QR_SECRET } from '../lib/qr-engine';

// اختبار حي لمسار /api/attendance/scan ضد خادم قيد التشغيل وقاعدة محلية.
// التشغيل (مع ضبط TZ للخادم بحيث يقع الوقت داخل نافذة الدوام):
//   npx next dev -H 127.0.0.1 -p 3000 --webpack
//   TZ=America/New_York QR_SECRET=... SESSION_SECRET=... npx tsx scripts/live-scan-check.ts
// لا يغيّر آلية الرمز، ولا يضيف GPS أو jti؛ ينشئ سجل حضور واحداً ثم يحذفه.

const BASE = process.env.LIVE_BASE_URL ?? 'http://127.0.0.1:3000';

async function main() {
  const employees = await prisma.employee.findMany({
    where: { isActive: true },
    orderBy: { id: 'asc' },
    select: { id: true, name: true, email: true, role: true, tokenVersion: true },
  });
  const a = employees[0];
  const b = employees[1];
  const screen = await prisma.screenToken.findFirst({
    where: { revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { id: 'asc' },
    select: { id: true },
  });
  if (!a || !b || !screen) throw new Error('يلزم موظفان نشطان وتوكن شاشة نشط لإجراء الاختبار');

  const sessionA = await signSession({
    id: a.id, email: a.email, name: a.name, role: a.role, v: a.tokenVersion,
  });
  const valid = generateLiveMonitorToken(screen.id);
  const tampered = valid.slice(0, -1) + (valid.endsWith('A') ? 'B' : 'A');
  const now = Math.floor(Date.now() / 1000);
  const expired = jwt.sign(
    { screen: 'live-monitor', sid: screen.id, iat: now - 100, exp: now - 10 },
    QR_SECRET,
    { algorithm: 'HS256' }
  );

  const startedAt = new Date();
  const cases = [
    { label: '1) جلسة الموظف A مع employeeId للموظف B في الجسم', token: valid },
    { label: '2) رمز بتوقيع معدّل', token: tampered },
    { label: '3) رمز منتهٍ', token: expired },
  ];

  for (const item of cases) {
    const response = await fetch(`${BASE}/api/attendance/scan`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `auth-token=${sessionA}`,
      },
      body: JSON.stringify({ token: item.token, confirmEarlyLeave: false, employeeId: b.id }),
    });
    const raw = await response.text();
    console.log(`--- ${item.label}`);
    console.log(`HTTP ${response.status}`);
    console.log(raw);
    if (item === cases[0] && response.status === 200) {
      const body = JSON.parse(raw) as { employeeName?: string };
      assert.equal(body.employeeName, a.name, 'السجل يجب أن يُنسب لجلسة A لا لحقل employeeId');
      assert.ok(!raw.includes(b.name), 'الرد يجب ألا يحمل اسم الموظف B');
    }
  }

  const removed = await prisma.attendance.deleteMany({
    where: { employeeId: a.id, timestamp: { gte: startedAt } },
  });
  console.log(`\nتنظيف: حُذف ${removed.count} سجل حضور أنشأه الاختبار`);
}

void main()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
