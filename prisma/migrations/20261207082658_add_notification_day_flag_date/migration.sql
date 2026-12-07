-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "dayFlagDate" TEXT;

-- CreateIndex
CREATE INDEX "Notification_dayFlagDate_idx" ON "Notification"("dayFlagDate");
