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
    "qrRefreshInterval" INTEGER NOT NULL DEFAULT 30,
    "screenAllowedIps" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_CompanySettings" ("companyName", "createdAt", "gracePeriodMinutes", "id", "logoUrl", "qrRefreshInterval", "screenAllowedIps", "workEndTime", "workStartTime") SELECT "companyName", "createdAt", "gracePeriodMinutes", "id", "logoUrl", "qrRefreshInterval", "screenAllowedIps", "workEndTime", "workStartTime" FROM "CompanySettings";
DROP TABLE "CompanySettings";
ALTER TABLE "new_CompanySettings" RENAME TO "CompanySettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
