-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_AttendanceCorrectionRequest" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "employeeId" INTEGER NOT NULL,
    "date" DATETIME NOT NULL,
    "type" TEXT NOT NULL,
    "requestedTime" DATETIME NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "reviewedById" INTEGER,
    "reviewedAt" DATETIME,
    "decidedAttendanceId" INTEGER,
    "inRequestedTime" DATETIME,
    "outRequestedTime" DATETIME,
    "decidedInAttendanceId" INTEGER,
    "decidedOutAttendanceId" INTEGER,
    "originalInTime" DATETIME,
    "originalOutTime" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttendanceCorrectionRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AttendanceCorrectionRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "Employee" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AttendanceCorrectionRequest_decidedAttendanceId_fkey" FOREIGN KEY ("decidedAttendanceId") REFERENCES "Attendance" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AttendanceCorrectionRequest_decidedInAttendanceId_fkey" FOREIGN KEY ("decidedInAttendanceId") REFERENCES "Attendance" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AttendanceCorrectionRequest_decidedOutAttendanceId_fkey" FOREIGN KEY ("decidedOutAttendanceId") REFERENCES "Attendance" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_AttendanceCorrectionRequest" ("createdAt", "date", "decidedAttendanceId", "employeeId", "id", "note", "reason", "requestedTime", "reviewedAt", "reviewedById", "status", "type") SELECT "createdAt", "date", "decidedAttendanceId", "employeeId", "id", "note", "reason", "requestedTime", "reviewedAt", "reviewedById", "status", "type" FROM "AttendanceCorrectionRequest";
DROP TABLE "AttendanceCorrectionRequest";
ALTER TABLE "new_AttendanceCorrectionRequest" RENAME TO "AttendanceCorrectionRequest";
CREATE UNIQUE INDEX "AttendanceCorrectionRequest_decidedAttendanceId_key" ON "AttendanceCorrectionRequest"("decidedAttendanceId");
CREATE UNIQUE INDEX "AttendanceCorrectionRequest_decidedInAttendanceId_key" ON "AttendanceCorrectionRequest"("decidedInAttendanceId");
CREATE UNIQUE INDEX "AttendanceCorrectionRequest_decidedOutAttendanceId_key" ON "AttendanceCorrectionRequest"("decidedOutAttendanceId");
CREATE INDEX "AttendanceCorrectionRequest_employeeId_status_idx" ON "AttendanceCorrectionRequest"("employeeId", "status");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
