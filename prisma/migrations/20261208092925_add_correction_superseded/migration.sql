-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "correctionRequestId" INTEGER;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Attendance" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "date" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "timestamp" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "lateReason" TEXT,
    "employeeId" INTEGER NOT NULL,
    "correctionRequestId" INTEGER,
    "supersededByCorrectionRequestId" INTEGER,
    CONSTRAINT "Attendance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Attendance_correctionRequestId_fkey" FOREIGN KEY ("correctionRequestId") REFERENCES "AttendanceCorrectionRequest" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Attendance_supersededByCorrectionRequestId_fkey" FOREIGN KEY ("supersededByCorrectionRequestId") REFERENCES "AttendanceCorrectionRequest" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Attendance" ("correctionRequestId", "date", "employeeId", "id", "lateReason", "status", "timestamp", "type") SELECT "correctionRequestId", "date", "employeeId", "id", "lateReason", "status", "timestamp", "type" FROM "Attendance";
DROP TABLE "Attendance";
ALTER TABLE "new_Attendance" RENAME TO "Attendance";
CREATE UNIQUE INDEX "Attendance_correctionRequestId_key" ON "Attendance"("correctionRequestId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
