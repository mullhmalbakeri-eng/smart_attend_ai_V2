import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const employees = await prisma.employee.findMany();
  let updated = 0;

  for (const emp of employees) {
    // bcrypt hashes always start with $2 — لو مو مشفرة نشفرها
    if (!emp.password.startsWith('$2')) {
      await prisma.employee.update({
        where: { id: emp.id },
        data: { password: await bcrypt.hash(emp.password, 10) },
      });
      updated++;
    }
  }

  console.log(`تم تشفير ${updated} من ${employees.length} كلمة مرور`);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
