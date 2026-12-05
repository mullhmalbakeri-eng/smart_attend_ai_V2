import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const employees = await prisma.employee.findMany();

  let updated = 0;
  let skipped = 0;

  for (const emp of employees) {
    const isBcryptHash = /^\$2[aby]\$/.test(emp.password);

    if (isBcryptHash) {
      skipped++;
      continue;
    }

    const hashed = await bcrypt.hash(emp.password, 10);
    await prisma.employee.update({
      where: { id: emp.id },
      data: { password: hashed },
    });

    console.log(`✅ تم تشفير كلمة مرور: ${emp.email}`);
    updated++;
  }

  console.log(`\nالنتيجة: ${updated} موظف تم تحديثهم، ${skipped} موظف كانوا مشفّرين أصلاً.`);
}

main()
  .catch((e) => {
    console.error('خطأ:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
