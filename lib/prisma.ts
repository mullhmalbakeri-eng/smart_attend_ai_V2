import { PrismaClient } from '@prisma/client'

const globalForPrisma = global as unknown as { prisma: PrismaClient }

// DATABASE_URL يسمح بتشغيل التطبيق على قاعدة ديمو (file:./nabd-demo.db)
// دون تعديل schema.prisma. عند غيابه نرجع للسلوك الافتراضي (file:./dev.db).
const databaseUrl = process.env.DATABASE_URL

export const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    // سجل الاستعلامات مطفأ افتراضياً (يغرق الـ terminal) — فعّله بـ DEBUG_PRISMA=1 عند الحاجة
    log: process.env.DEBUG_PRISMA === '1' ? ['query'] : [],
    ...(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : {}),
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma
