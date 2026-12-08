-- AlterTable
ALTER TABLE "AttendanceCorrectionRequest" ADD COLUMN "reasonCategory" TEXT;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_CompanySettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "companyName" TEXT NOT NULL DEFAULT 'شركة الاتحاد',
    "logoUrl" TEXT,
    "workStartTime" TEXT NOT NULL DEFAULT '09:00',
    "workEndTime" TEXT NOT NULL DEFAULT '17:00',
    "gracePeriodMinutes" INTEGER NOT NULL DEFAULT 15,
    "checkInOpensMinutesBefore" INTEGER NOT NULL DEFAULT 60,
    "checkOutClosesMinutesAfter" INTEGER NOT NULL DEFAULT 240,
    "allowEarlyLeave" BOOLEAN NOT NULL DEFAULT true,
    "correctionMonthlyLimit" INTEGER NOT NULL DEFAULT 3,
    "correctionDeadlineDays" INTEGER NOT NULL DEFAULT 3,
    "qrRefreshInterval" INTEGER NOT NULL DEFAULT 30,
    "screenAllowedIps" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_CompanySettings" ("allowEarlyLeave", "checkInOpensMinutesBefore", "checkOutClosesMinutesAfter", "companyName", "createdAt", "gracePeriodMinutes", "id", "logoUrl", "qrRefreshInterval", "screenAllowedIps", "workEndTime", "workStartTime") SELECT "allowEarlyLeave", "checkInOpensMinutesBefore", "checkOutClosesMinutesAfter", "companyName", "createdAt", "gracePeriodMinutes", "id", "logoUrl", "qrRefreshInterval", "screenAllowedIps", "workEndTime", "workStartTime" FROM "CompanySettings";
DROP TABLE "CompanySettings";
ALTER TABLE "new_CompanySettings" RENAME TO "CompanySettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- إغلاق الطلبات المعلقة المكررة (يبقى الأقدم معلقاً وحده، والبقية مرفوضة دون حذف)
UPDATE "AttendanceCorrectionRequest"
SET "status" = 'REJECTED',
    "note" = 'أُغلق آلياً: طلب مكرر معلق لنفس اليوم',
    "reviewedAt" = CURRENT_TIMESTAMP
WHERE "status" = 'PENDING'
  AND "id" NOT IN (
    SELECT MIN("id") FROM "AttendanceCorrectionRequest"
    WHERE "status" = 'PENDING'
    GROUP BY "employeeId", "date"
  );

-- منع التكرار في القاعدة نفسها: فهرس فريد جزئي للمعلقة لكل (موظف، يوم)
CREATE UNIQUE INDEX "AttendanceCorrectionRequest_pending_day_key"
ON "AttendanceCorrectionRequest"("employeeId", "date")
WHERE "status" = 'PENDING';
