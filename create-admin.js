const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const readline = require('node:readline/promises');

const prisma = new PrismaClient(
  process.env.DATABASE_URL
    ? { datasources: { db: { url: process.env.DATABASE_URL } } }
    : undefined
);

const MIN_PASSWORD_LENGTH = 8;
const ADMIN_EMAIL = (process.argv[2] || process.env.ADMIN_EMAIL || 'admin@test.com')
  .toLowerCase()
  .trim();
const ADMIN_NAME = process.env.ADMIN_NAME || 'Administrator';

async function readPasswordFromInput() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return await rl.question('Admin password (min 8 characters): ');
  } finally {
    rl.close();
  }
}

async function main() {
  // كلمة المرور تأتي من المدخل وقت التشغيل فقط — لا افتراضي ولا نص صريح في الكود.
  const password = await readPasswordFromInput();

  if (!password) {
    throw new Error('Admin password is required; no default password is used');
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Admin password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  if (!ADMIN_EMAIL.includes('@')) {
    throw new Error('Admin email is invalid');
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  let dept = await prisma.department.findFirst();
  if (!dept) {
    dept = await prisma.department.create({ data: { name: 'الإدارة' } });
    console.log('Department created:', dept.id);
  }

  const admin = await prisma.employee.upsert({
    where: { email: ADMIN_EMAIL },
    update: {
      password: hashedPassword,
      role: 'ADMIN',
      name: ADMIN_NAME,
      isActive: true,
      // تغيير كلمة المرور/الدور يُبطل كل الجلسات الأقدم
      tokenVersion: { increment: 1 },
    },
    create: {
      email: ADMIN_EMAIL,
      password: hashedPassword,
      role: 'ADMIN',
      name: ADMIN_NAME,
      departmentId: dept.id,
    },
  });

  console.log('Admin created/updated:', admin.email);
  console.log('Role:', admin.role);
  console.log('Password was read from input; nothing printed.');

  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
