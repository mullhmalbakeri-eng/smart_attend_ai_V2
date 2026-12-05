-- CreateTable
CREATE TABLE "DayFlag" (
    "date" TEXT NOT NULL PRIMARY KEY,
    "scannedCount" INTEGER NOT NULL,
    "lateCount" INTEGER NOT NULL,
    "lateRatio" REAL NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUGGESTED',
    "reviewedById" INTEGER,
    "reviewedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
