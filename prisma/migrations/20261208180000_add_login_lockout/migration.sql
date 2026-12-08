-- حماية تسجيل الدخول: عدّاد المحاولات الخاطئة + موعد رفع القفل
ALTER TABLE "Employee" ADD COLUMN "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Employee" ADD COLUMN "lockedUntil" DATETIME;
