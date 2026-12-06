-- AlterTable
ALTER TABLE "CompanySettings" ADD COLUMN "screenAllowedIps" TEXT;

-- CreateTable
CREATE TABLE "ScreenToken" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME,
    "revokedAt" DATETIME,
    "lastUsedAt" DATETIME,
    "lastIp" TEXT
);

-- CreateIndex
CREATE UNIQUE INDEX "ScreenToken_tokenHash_key" ON "ScreenToken"("tokenHash");
