/**
 * scripts/nabd-demo-seed.ts
 * — ينشئ قاعدة ديمو منفصلة: prisma/nabd-demo.db (نسخة من prisma/dev.db)
 *
 * • لا يشغّل أي prisma migrate داخل السكربت.
 * • ينسخ prisma/dev.db إلى prisma/nabd-demo.db ثم يعمل على النسخة فقط.
 * • يتصل عبر datasources في PrismaClient بـ file:./nabd-demo.db،
 *   ويرفض العمل إذا كان المسار يشير إلى dev.db.
 * • يمسح جداول الحضور/الموظفين/الإجازات/الإشعارات/DayFlag في نسخة الديمو فقط.
 * • يعبّئ: 25 موظفاً، 40 يوم عمل، وقت وصول شخصي + ضجيج،
 *   يوم ثلج 45%، يوم خفيف 20%، وموظف يتأخر تدريجياً في آخر 5 أسابيع.
 * • بعده يشغّل evaluateDay و runNabdForDate على بيانات القاعدة الفعلية.
 *
 * التشغيل: npx tsx scripts/nabd-demo-seed.ts
 */

import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.join(__dirname, '..');
const PRISMA_DIR = path.join(ROOT, 'prisma');
const DEV_DB = path.join(PRISMA_DIR, 'dev.db');
const DEMO_DB = path.join(PRISMA_DIR, 'nabd-demo.db');
const DEMO_URL = 'file:./nabd-demo.db';

const EMPLOYEE_COUNT = 25;
const WORKDAY_COUNT = 40;
const SNOW_DAY_INDEX = 20; // يوم العمل رقم 21 → 45% متأخرون
const LIGHT_DAY_INDEX = 28; // يوم العمل رقم 29 → 20% متأخرون
const GRADUAL_START_INDEX = WORKDAY_COUNT - 25; // آخر 25 يوم عمل = 5 أسابيع
const GRADUAL_EMPLOYEE_INDEX = 1; // موظف غير حساب الأدمن
// انجراف فعلي تدريجي: +1.5 دقيقة لكل يوم عمل خلال آخر 25 يوم عمل (يصل إلى +36 دقيقة)
const GRADUAL_DRIFT_MIN_PER_DAY = 1.5;
// موظف مستقر (غير المتدرج) يصل في آخر يوم عمل وحده بعد نمطه بحوالي 45 دقيقة (بيانات ديمو فقط)
const SPIKE_EMPLOYEE_INDEX = 2;
const SPIKE_LAST_DAY_MINUTES = 45;

// حساب الأدمن المعروف — في نسخة الديمو فقط
const ADMIN_EMAIL = 'admin-demo@example.com';
const ADMIN_PASSWORD = 'Demo@12345';

// حساب موظف ديمو معروف للدخول العادي — يُنشأ إن لم يكن موجوداً (نسخة الديمو فقط، بلا سجلات حضور)
const DEMO_EMPLOYEE_EMAIL = 'employee-demo@example.com';
const DEMO_EMPLOYEE_PASSWORD = 'Demo@12345';

function refuse(message: string): never {
  console.error(`❌ ${message}`);
  process.exit(1);
}

// وسائط التشغيل: --ref-date=YYYY-MM-DD (الافتراضي اليوم) و--seed=N (الافتراضي 20261205)
// بنفس القيمتين يعطي التشغيلان بيانات متطابقة (تواريخ + RNG).
// تُقبل الصيغتان: --key=value و--key value.
function parseSeedRunArgs(argv: string[]): { refDate: Date; seed: number } {
  let refDate = new Date();
  refDate.setHours(0, 0, 0, 0);
  let seed = 20261205;
  const valueAfter = (flag: string): string | undefined => {
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === flag) return argv[i + 1];
      if (argv[i].startsWith(`${flag}=`)) return argv[i].slice(flag.length + 1);
    }
    return undefined;
  };
  const refValue = valueAfter('--ref-date');
  if (refValue !== undefined) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(refValue);
    if (!match) refuse(`--ref-date يجب أن تكون بصيغة YYYY-MM-DD (وصل: ${refValue})`);
    const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (
      parsed.getFullYear() !== Number(match[1]) ||
      parsed.getMonth() !== Number(match[2]) - 1 ||
      parsed.getDate() !== Number(match[3])
    ) {
      refuse(`--ref-date تاريخ غير صالح: ${refValue}`);
    }
    refDate = parsed;
  }
  const seedValue = valueAfter('--seed');
  if (seedValue !== undefined) {
    const parsedSeed = Number(seedValue);
    if (!Number.isInteger(parsedSeed)) refuse(`--seed يجب أن يكون عدداً صحيحاً (وصل: ${seedValue})`);
    seed = parsedSeed;
  }
  return { refDate, seed };
}

const SEED_ARGS = parseSeedRunArgs(process.argv.slice(2));

// ── Guard: never operate on dev.db ──────────────────────────────────────────
if (
  path.basename(DEMO_DB) === 'dev.db' ||
  path.resolve(DEMO_DB) === path.resolve(DEV_DB) ||
  DEMO_URL.includes('dev.db')
) {
  refuse('سكربت الديمو يرفض العمل على dev.db. تم الإيقاف.');
}
if (!fs.existsSync(DEV_DB)) {
  refuse(`لا يوجد ملف ${DEV_DB} لنسخه.`);
}

// ── Copy dev.db → nabd-demo.db (ملف جديد) ───────────────────────────────────
try {
  fs.copyFileSync(DEV_DB, DEMO_DB);
} catch (error) {
  refuse(`تعذّر نسخ ${DEV_DB} إلى ${DEMO_DB} (أوقف خادم dev أولاً). ${String(error)}`);
}
process.env.DATABASE_URL = DEMO_URL;

// ── Seeded RNG for reproducible demo data ───────────────────────────────────
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

/**
 * آخر `count` أيام عمل قبل تاريخ مرجعي (تواريخ نسبية دائماً): آخر يوم عمل
 * strictly قبل التاريخ المرجعي (--ref-date أو اليوم)، ثم الرجوع للخلف.
 * الجمعة (5) والسبت (6) عطلة ولا تدخل. بهذا يبقى آخر يوم في بيانات الديمو
 * هو آخر يوم عمل قبل المرجع، ويبقى يوم الثلج داخل البيانات بتاريخه النسبي.
 */
function buildWorkdaysEndingBefore(refDate: Date, count: number): Date[] {
  const days: Date[] = [];
  const d = new Date(refDate);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - 1); // strictly قبل التاريخ المرجعي
  while (days.length < count) {
    const dow = d.getDay();
    if (dow !== 5 && dow !== 6) days.push(new Date(d));
    d.setDate(d.getDate() - 1);
  }
  return days.reverse();
}

function atMinutes(day: Date, totalMinutes: number): Date {
  const ts = new Date(day);
  const total = Math.round(totalMinutes);
  ts.setHours(Math.floor(total / 60), total % 60, 0, 0);
  return ts;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

async function main() {
  const rng = mulberry32(SEED_ARGS.seed);
  const demoPrisma = new PrismaClient({
    datasources: { db: { url: DEMO_URL } },
  });

  // اجعل lib/prisma (المستخدم داخل lib/nabd وlib/attendance-logic) يعيد استخدام
  // نفس عميل الديمو، حتى runNabdForDate/evaluateDay يقرآن من nabd-demo.db.
  (globalThis as unknown as { prisma: PrismaClient }).prisma = demoPrisma;

  // استيراد ديناميكي بعد تثبيت عميل الديمو
  const {
    evaluateDay,
    getDaySample,
    getPriorWorkdayRatios,
    getActiveEmployeeCount,
    formatDateKey,
    runNabdForDate,
  } = await import('../lib/nabd/exceptional-day');
  const { getAttendanceSettings, computeAttendanceStatus } = await import('../lib/attendance-logic');

  try {
    console.log(`🗂️  نسخة الديمو: ${DEMO_DB}`);
    console.log(`🔌 الاتصال عبر datasources: ${DEMO_URL}`);

    // ── مسح نسخة الديمو فقط (ترتيب آمن للمفاتيح الأجنبية) ──────────────────
    await demoPrisma.notification.deleteMany({});
    await demoPrisma.leaveRequest.deleteMany({});
    await demoPrisma.attendance.deleteMany({});
    await demoPrisma.qrToken.deleteMany({});
    await demoPrisma.dayFlag.deleteMany({});
    await demoPrisma.employee.deleteMany({});
    await demoPrisma.department.deleteMany({});
    await demoPrisma.companySettings.deleteMany({});
    console.log('🧹 تم مسح جداول الديمو (حضور/موظفون/إجازات/إشعارات/DayFlag).');

    // ── الأقسام والإعدادات ──────────────────────────────────────────────────
    const deptNames = ['الموارد البشرية', 'تقنية المعلومات', 'المالية', 'العمليات', 'التسويق'];
    const departments: Array<{ id: number; name: string }> = [];
    for (const name of deptNames) {
      departments.push(await demoPrisma.department.create({ data: { name } }));
    }

    await demoPrisma.companySettings.create({
      data: {
        companyName: 'شركة الديمو — نبض',
        workStartTime: '09:00',
        workEndTime: '17:00',
        gracePeriodMinutes: 15,
        qrRefreshInterval: 30,
      },
    });

    // ── 25 موظفاً ───────────────────────────────────────────────────────────
    const employeePasswordHash = await bcrypt.hash('123456', 10);
    const adminPasswordHash = await bcrypt.hash(ADMIN_PASSWORD, 10);
    const employees: Array<{ id: number; name: string }> = [];
    for (let i = 0; i < EMPLOYEE_COUNT; i++) {
      const isDemoAdmin = i === 0;
      const employee = await demoPrisma.employee.create({
        data: {
          email: isDemoAdmin ? ADMIN_EMAIL : `demo${i + 1}@nabd.local`,
          name: isDemoAdmin ? 'مدير الديمو' : `موظف الديمو ${i + 1}`,
          password: isDemoAdmin ? adminPasswordHash : employeePasswordHash,
          // المدير الوحيد هو admin-demo — البقية EMPLOYEE حتى لا تختلط الأدوار في التجارب
          role: isDemoAdmin ? 'ADMIN' : 'EMPLOYEE',
          departmentId: departments[i % departments.length].id,
          isActive: true,
          annualLeaveBalance: 21,
        },
      });
      employees.push({ id: employee.id, name: employee.name });
    }

    const settings = await getAttendanceSettings();
    const workdays = buildWorkdaysEndingBefore(SEED_ARGS.refDate, WORKDAY_COUNT);
    console.log(
      `📅 نطاق الديمو النسبي: ${workdays[0].toDateString()} → ${workdays[workdays.length - 1].toDateString()} ` +
        `(آخر يوم عمل قبل المرجع) refDate=${formatDateKey(SEED_ARGS.refDate)} seed=${SEED_ARGS.seed}`
    );

    // وقت وصول شخصي لكل موظف (حوالي 09:05 ± 8 دقائق)
    const personalBase = employees.map(() => 9 * 60 + 5 + (rng() - 0.5) * 16);

    // يوم الثلج: 20 حاضراً و9 متأخرين = 45%
    const snowAttendees = employees.slice(0, 20);
    const snowLate = new Set(snowAttendees.slice(0, 9).map((e) => e.id));
    // اليوم الخفيف: 20 حاضراً و4 متأخرين = 20%
    const lightAttendees = employees.slice(0, 20);
    const lightLate = new Set(lightAttendees.slice(0, 4).map((e) => e.id));

    let attendanceRows = 0;

    // ── توليد الحضور الفعلي (IN + OUT) لكل يوم عمل ─────────────────────────
    for (let dayIdx = 0; dayIdx < workdays.length; dayIdx++) {
      const day = workdays[dayIdx];
      const isSnow = dayIdx === SNOW_DAY_INDEX;
      const isLight = dayIdx === LIGHT_DAY_INDEX;
      const attendees = isSnow || isLight ? employees.slice(0, 20) : employees;
      const forcedLate = isSnow ? snowLate : isLight ? lightLate : null;
      const sharedShock = (rng() - 0.5) * 8; // ضجيج يومي مشترك بالدقائق

      for (let empIdx = 0; empIdx < attendees.length; empIdx++) {
        const employee = attendees[empIdx];
        let arrival: number;

        if (forcedLate) {
          if (forcedLate.has(employee.id)) {
            arrival = 9 * 60 + 16 + rng() * 44; // 09:16–10:00
          } else {
            arrival = 8 * 60 + 35 + rng() * 35; // 08:35–09:10
          }
        } else {
          // وقت شخصي + صدمة يومية مشتركة + ضجيج فردي (≈ 8 دقائق انحراف)
          const noise = (rng() + rng() + rng() - 1.5) * 16;
          arrival = personalBase[empIdx] + sharedShock + noise;

          // موظف واحد ينجرف فعلياً +1.5 دقيقة/يوم عمل في آخر 25 يوم عمل
          // (تراكم يومي حقيقي: اليوم الأول +0 ثم +1.5، +3، … حتى +36 في اليوم الأخير)
          if (empIdx === GRADUAL_EMPLOYEE_INDEX && dayIdx >= GRADUAL_START_INDEX) {
            arrival += (dayIdx - GRADUAL_START_INDEX) * GRADUAL_DRIFT_MIN_PER_DAY;
          }

          // موظف مستقر آخر: لا انحراف إطلاقاً إلا في آخر يوم عمل (+45 دقيقة لمرة واحدة)
          if (empIdx === SPIKE_EMPLOYEE_INDEX && dayIdx === WORKDAY_COUNT - 1) {
            arrival += SPIKE_LAST_DAY_MINUTES;
          }
        }

        arrival = clamp(arrival, 7 * 60, 12 * 60);
        const inTs = atMinutes(day, arrival);
        const inStatus = computeAttendanceStatus('IN', inTs, settings);
        await demoPrisma.attendance.create({
          data: {
            employeeId: employee.id,
            timestamp: inTs,
            date: inTs,
            type: 'IN',
            status: inStatus,
            // يوم الثلج: أغلب متأخريه بسبب الطقس، وبعضهم بلا سبب
            lateReason: isSnow && inStatus === 'LATE' && empIdx < 7 ? 'WEATHER' : null,
          },
        });

        const outTs = atMinutes(day, 17 * 60 + rng() * 25);
        const outStatus = computeAttendanceStatus('OUT', outTs, settings);
        await demoPrisma.attendance.create({
          data: { employeeId: employee.id, timestamp: outTs, date: outTs, type: 'OUT', status: outStatus },
        });

        attendanceRows += 2;
      }
    }

    // ── تقييم بيانات القاعدة الفعلية (ليس نسباً محقونة) ────────────────────
    const activeEmployees = await getActiveEmployeeCount();
    const snowDate = formatDateKey(workdays[SNOW_DAY_INDEX]);
    const lightDate = formatDateKey(workdays[LIGHT_DAY_INDEX]);

    async function evaluateFromDb(dateKey: string) {
      const [sample, historyRatios] = await Promise.all([
        getDaySample(dateKey, settings),
        getPriorWorkdayRatios(dateKey, settings),
      ]);
      return {
        sample,
        historyRatios,
        evaluation: evaluateDay(sample, { activeEmployees, historyRatios }),
      };
    }

    const snow = await evaluateFromDb(snowDate);
    const light = await evaluateFromDb(lightDate);

    console.log('\n=== evaluateDay على بيانات القاعدة الفعلية ===');
    console.log(
      `يوم الثلج ${snowDate}: scanned=${snow.evaluation.scannedCount} late=${snow.evaluation.lateCount} ` +
        `ratio=${pct(snow.evaluation.lateRatio)} threshold=${pct(snow.evaluation.threshold)} ` +
        `rule=${snow.evaluation.rule} historyLen=${snow.historyRatios.length} ` +
        `minSample=${snow.evaluation.minSample} sampleOk=${snow.evaluation.sampleOk} ` +
        `suggest=${snow.evaluation.suggest} | ${snow.evaluation.reason}`
    );
    console.log(
      `اليوم الخفيف ${lightDate}: scanned=${light.evaluation.scannedCount} late=${light.evaluation.lateCount} ` +
        `ratio=${pct(light.evaluation.lateRatio)} threshold=${pct(light.evaluation.threshold)} ` +
        `rule=${light.evaluation.rule} historyLen=${light.historyRatios.length} ` +
        `minSample=${light.evaluation.minSample} sampleOk=${light.evaluation.sampleOk} ` +
        `suggest=${light.evaluation.suggest} | ${light.evaluation.reason}`
    );

    // ── runNabdForDate على نفس البيانات ────────────────────────────────────
    const snowRun = await runNabdForDate(snowDate, { force: true });
    const lightRun = await runNabdForDate(lightDate, { force: true });

    console.log('\n=== runNabdForDate ===');
    console.log(
      `يوم الثلج ${snowDate}: suggested=${snowRun.suggested} skipped=${snowRun.skipped ?? '-'} ` +
        `flag=${snowRun.flag ? 'created' : 'none'} | ${snowRun.reason}`
    );
    console.log(
      `اليوم الخفيف ${lightDate}: suggested=${lightRun.suggested} skipped=${lightRun.skipped ?? '-'} ` +
        `flag=${lightRun.flag ? 'created' : 'none'} | ${lightRun.reason}`
    );

    // ── تحقق من الموظف المتأخر تدريجياً ────────────────────────────────────
    const gradualEmployee = employees[GRADUAL_EMPLOYEE_INDEX];
    const gradualIn = await demoPrisma.attendance.findMany({
      where: { employeeId: gradualEmployee.id, type: 'IN' },
      select: { timestamp: true },
      orderBy: { timestamp: 'asc' },
    });
    const gradualLate = gradualIn.map(
      (row) => computeAttendanceStatus('IN', row.timestamp, settings) === 'LATE'
    );
    const earlier = gradualLate.slice(0, GRADUAL_START_INDEX);
    const lastWeeks = gradualLate.slice(GRADUAL_START_INDEX);
    console.log(
      `\nموظف متأخر تدريجياً (${gradualEmployee.name}): lateDays آخر ${lastWeeks.length} يوم عمل = ` +
        `${lastWeeks.filter(Boolean).length} | أول ${earlier.length} يوم = ${earlier.filter(Boolean).length}`
    );

    // حساب الموظف المعروف للديمو (يُنشأ إن لم يكن موجوداً) — بعد التوليد حتى لا يتغير أي حساب قائم
    const existingDemoEmployee = await demoPrisma.employee.findUnique({
      where: { email: DEMO_EMPLOYEE_EMAIL },
      select: { id: true },
    });
    if (!existingDemoEmployee) {
      await demoPrisma.employee.create({
        data: {
          email: DEMO_EMPLOYEE_EMAIL,
          name: 'موظف الديمو',
          password: await bcrypt.hash(DEMO_EMPLOYEE_PASSWORD, 10),
          role: 'EMPLOYEE',
          departmentId: departments[0].id,
          isActive: true,
          annualLeaveBalance: 21,
        },
      });
    }

    const [empCount, attCount, flagCount, notifCount] = await Promise.all([
      demoPrisma.employee.count(),
      demoPrisma.attendance.count(),
      demoPrisma.dayFlag.count(),
      demoPrisma.notification.count(),
    ]);
    console.log(
      `\nemployees=${empCount} attendanceRows=${attCount} (created=${attendanceRows}) ` +
        `dayFlags=${flagCount} notifications=${notifCount}`
    );

    // ── التحقق من حساب الأدمن المعروف (نسخة الديمو فقط) ─────────────────────
    const adminAccount = await demoPrisma.employee.findUnique({
      where: { email: ADMIN_EMAIL },
      select: { email: true, role: true, password: true, isActive: true },
    });
    const adminPasswordOk = adminAccount
      ? await bcrypt.compare(ADMIN_PASSWORD, adminAccount.password)
      : false;
    console.log(
      `\n🔐 حساب ADMIN (في نسخة الديمو فقط): ${ADMIN_EMAIL} / ${ADMIN_PASSWORD} | ` +
        `role=${adminAccount?.role ?? 'MISSING'} isActive=${adminAccount?.isActive ?? 'MISSING'} ` +
        `bcryptOk=${adminPasswordOk}`
    );
    const demoEmployeeAccount = await demoPrisma.employee.findUnique({
      where: { email: DEMO_EMPLOYEE_EMAIL },
      select: { email: true, role: true, password: true, isActive: true },
    });
    const demoEmployeePasswordOk = demoEmployeeAccount
      ? await bcrypt.compare(DEMO_EMPLOYEE_PASSWORD, demoEmployeeAccount.password)
      : false;
    console.log(
      `👤 حساب موظف للديمو (في نسخة الديمو فقط): ${DEMO_EMPLOYEE_EMAIL} / ${DEMO_EMPLOYEE_PASSWORD} | ` +
        `role=${demoEmployeeAccount?.role ?? 'MISSING'} isActive=${demoEmployeeAccount?.isActive ?? 'MISSING'} ` +
        `bcryptOk=${demoEmployeePasswordOk}`
    );
    console.log('✅ قاعدة الديمو جاهزة. لم يُكتب أي شيء في dev.db.');
  } finally {
    await demoPrisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('❌ فشل سكربت الديمو:', error);
  process.exit(1);
});
