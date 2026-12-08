"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, CheckCircle, XCircle, Sparkles } from "lucide-react";
import { formatArabicDate } from "@/lib/format";
import { LATE_REASON_OPTIONS, isLateReason, type LateReason } from "@/lib/late-reason";

type LateReasonCounts = Record<LateReason | "EMPTY", number>;

// بطاقة "نبض الشركة": تعرض اقتراح اليوم الاستثنائي (اقتراح فقط — لا قرار تلقائي)
// وآخر 5 أيام معتمدة. للأدمن فقط؛ تختفي بصمت لغير الأدمن (403).

interface NabdDay {
  date: string;
  scannedCount: number;
  lateCount: number;
  lateRatio: number;
  exemptUntilMinutes: number | null;
  status: "SUGGESTED" | "APPROVED" | "REJECTED";
}

interface NabdPayload {
  suggestion: NabdDay | null;
  recentApproved: NabdDay[];
}

interface MiniBucket {
  startMinutes: number;
  count: number;
  exemptCount: number;
  lateCount: number;
}

function formatMinutesShort(minutes: number): string {
  const total = Math.round(minutes);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function formatDateAr(dateKey: string): string {
  return formatArabicDate(dateKey);
}

export default function NabdPulseCard() {
  const [data, setData] = useState<NabdPayload | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // مخطط مصغر لتوزيع وصول يوم الاقتراح (يظهر فقط مع اقتراح معلّق) — مربوط بتاريخه لمنع عرض بيانات يوم سابق
  const [miniChart, setMiniChart] = useState<{
    date: string;
    buckets: MiniBucket[];
    thresholdMinutes: number | null;
    lateArrivalMinutes: number[];
    lateReasonCounts: LateReasonCounts;
  } | null>(null);
  // سقف الإعفاء القابل للتحرير عند الاعتماد (HH:MM، فارغ = بلا سقف/السلوك القديم)
  const [capInput, setCapInput] = useState("");

  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/nabd/days", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setVisible(false);
        return;
      }
      if (!res.ok) {
        setLoadError(true);
        setVisible(true);
        return;
      }
      const json: NabdPayload = await res.json();
      setLoadError(false);
      setData(json);
      setVisible(true);
    } catch {
      setLoadError(true);
      setVisible(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- جلب خارجي عند التحميل (نفس نمط DynamicScanner)
    load();
  }, [load]);

  // عند ظهور اقتراح معلّق فقط: جلب توزيع وصول ذلك اليوم للمخطط المصغر
  const suggestionDate = data?.suggestion?.date ?? null;
  useEffect(() => {
    if (!suggestionDate) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/attendance?date=${suggestionDate}`, { cache: "no-store" });
        if (cancelled || !res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        // أوقات أول دخول للمتأخرين فعلياً (لعدّ المعفيّين عند أي سقف) — السجلات مرتبة تنازلياً،
        // فنمرّ بترتيب عكسي زمنياً ونأخذ أول IN لكل موظف.
        const records: Array<{ employeeId?: number; user?: { id?: number }; type?: string; status?: string; timestamp?: string; lateReason?: string | null }> =
          Array.isArray(json.records) ? json.records : [];
        const firstInByEmployee = new Map<number, { status: string; ts: Date; lateReason: string | null }>();
        for (let i = records.length - 1; i >= 0; i--) {
          const record = records[i];
          const employeeId = record.employeeId ?? record.user?.id;
          if (record.type !== "IN" || typeof employeeId !== "number" || firstInByEmployee.has(employeeId)) continue;
          const ts = new Date(record.timestamp ?? "");
          if (!Number.isNaN(ts.getTime()))
            firstInByEmployee.set(employeeId, { status: record.status ?? "", ts, lateReason: record.lateReason ?? null });
        }
        const lateEntries = [...firstInByEmployee.values()].filter((entry) => entry.status === "LATE");
        const lateArrivalMinutes = lateEntries.map(
          (entry) => entry.ts.getHours() * 60 + entry.ts.getMinutes() + entry.ts.getSeconds() / 60
        );
        // توزيع أسباب التأخير (عرض فقط — لا يؤثر في العتبة ولا في الإعفاء)
        const lateReasonCounts: LateReasonCounts = { TRAFFIC: 0, WEATHER: 0, TRANSPORT: 0, PERSONAL: 0, EMPTY: 0 };
        for (const entry of lateEntries) {
          if (isLateReason(entry.lateReason)) lateReasonCounts[entry.lateReason]++;
          else lateReasonCounts.EMPTY++;
        }
        setMiniChart({
          date: suggestionDate,
          buckets: Array.isArray(json.summary?.arrivalBuckets) ? json.summary.arrivalBuckets : [],
          thresholdMinutes:
            typeof json.summary?.lateThresholdMinutes === "number"
              ? json.summary.lateThresholdMinutes
              : null,
          lateArrivalMinutes,
          lateReasonCounts,
        });
      } catch {
        // المخطط اختياري — غيابه لا يعطل قرار الاعتماد
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [suggestionDate]);

  // مزامنة حقل السقف مع السقف المقترح المخزّن عند تغيّر الاقتراح
  const suggestionCap = data?.suggestion?.exemptUntilMinutes ?? null;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- مزامنة حقل تحرير مع قيمة الاقتراح المحمّلة
    setCapInput(suggestionCap === null ? "" : formatMinutesShort(suggestionCap));
  }, [suggestionDate, suggestionCap]);

  const parsedCap: { valid: boolean; minutes: number | null } = (() => {
    const value = capInput.trim();
    if (value === "") return { valid: true, minutes: null };
    const match = /^(\d{1,2}):(\d{2})$/.exec(value);
    if (!match) return { valid: false, minutes: null };
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 24 || minutes > 59 || (hours === 24 && minutes !== 0)) return { valid: false, minutes: null };
    return { valid: true, minutes: hours * 60 + minutes };
  })();

  const review = async (action: "approve" | "reject") => {
    if (!data?.suggestion || busy) return;
    if (action === "approve" && !parsedCap.valid) {
      setMessage("وقت سقف الإعفاء غير صحيح");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/nabd/days/${data.suggestion.date}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "approve"
            ? { action, exemptUntilMinutes: parsedCap.minutes }
            : { action }
        ),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setMessage(err.error || "تعذّر تنفيذ الإجراء");
        return;
      }
      setMessage(
        action === "approve"
          ? "تم اعتماد اليوم الاستثنائي — سيُستثنا تأخيره من عدّ التقارير"
          : "تم رفض الاقتراح — يبقى سجل الحضور كاملاً كما هو"
      );
      await load();
    } catch {
      setMessage("تعذّر تنفيذ الإجراء");
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 mb-8">
        <h2 className="text-lg font-bold text-[#1e293b] mb-1">نبض الشركة</h2>
        <p className="text-sm text-slate-600 mt-3">تعذّر تحميل بيانات النبض الآن.</p>
        <button
          type="button"
          onClick={() => {
            setLoadError(false);
            load();
          }}
          className="mt-3 px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!visible || !data) return null;

  const { suggestion, recentApproved } = data;

  // هندسة المخطط المصغر (ارتفاع SVG الفعلي 120px) — فقط إن طابقت البيانات تاريخ الاقتراح الحالي
  const miniBuckets =
    miniChart && suggestion && miniChart.date === suggestion.date ? miniChart.buckets : [];
  const miniThresholdMinutes =
    miniChart && suggestion && miniChart.date === suggestion.date ? miniChart.thresholdMinutes : null;
  const miniMax = Math.max(1, ...miniBuckets.map((b) => b.count));
  const MINI_W = 560;
  const MINI_H = 150;
  const MINI_PAD_L = 28;
  const MINI_PAD_R = 8;
  const MINI_PAD_T = 16;
  const MINI_PAD_B = 20;
  const miniPlotW = MINI_W - MINI_PAD_L - MINI_PAD_R;
  const miniPlotH = MINI_H - MINI_PAD_T - MINI_PAD_B;
  const miniBucketW = miniBuckets.length > 0 ? miniPlotW / miniBuckets.length : miniPlotW;
  const miniThresholdX =
    miniThresholdMinutes !== null && miniBuckets.length > 0
      ? MINI_PAD_L + ((miniThresholdMinutes - miniBuckets[0].startMinutes) / 10) * miniBucketW
      : null;
  const miniLabelEvery = Math.max(1, Math.ceil(miniBuckets.length / 5));

  // معاينة أعداد السقف الحالي: المعفيّون (عند السقف أو قبله) والباقون متأخرين
  const miniLateArrivals =
    miniChart && suggestion && miniChart.date === suggestion.date ? miniChart.lateArrivalMinutes : [];
  const totalLateForPreview = miniLateArrivals.length > 0 ? miniLateArrivals.length : suggestion?.lateCount ?? 0;
  const capBelowThreshold =
    parsedCap.valid &&
    parsedCap.minutes !== null &&
    miniThresholdMinutes !== null &&
    parsedCap.minutes < miniThresholdMinutes;
  const capUnusable = !parsedCap.valid || capBelowThreshold;
  const previewExempt =
    parsedCap.valid && miniLateArrivals.length > 0
      ? parsedCap.minutes === null
        ? totalLateForPreview
        : miniLateArrivals.filter((arrival) => arrival <= parsedCap.minutes!).length
      : null;
  const previewStillLate = previewExempt === null ? null : totalLateForPreview - previewExempt;

  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 mb-8">
      <div className="flex items-center gap-3 mb-1">
        <div className="w-10 h-10 bg-purple-50 rounded-xl flex items-center justify-center">
          <Activity className="w-5 h-5 text-purple-600" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-[#1e293b]">نبض الشركة</h2>
          <p className="text-xs text-slate-500">
            ملاحظة آلية: اقتراح فقط — لا يتخذ النظام أي قرار تلقائي
          </p>
        </div>
      </div>

      {suggestion ? (
        <div className="mt-4 p-4 bg-purple-50/60 border border-purple-100 rounded-xl">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm text-slate-600 mb-1">
                {formatDateAr(suggestion.date)}
              </p>
              <p className="text-2xl font-bold text-purple-700">
                {Math.round(suggestion.lateRatio * 100)}%
                <span className="text-sm font-normal text-slate-600 mr-2">
                  من الفريق تأخّروا ({suggestion.lateCount} من{" "}
                  {suggestion.scannedCount} من سجّلوا الحضور)
                </span>
              </p>
              <p className="text-xs text-slate-500 mt-1">
                هل نعتمد هذا اليوم استثنائياً؟ القرار قراركم — الاقتراح فقط.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => review("approve")}
                disabled={busy || capUnusable}
                className="flex items-center gap-2 px-4 py-2 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors"
              >
                <CheckCircle className="w-4 h-4" />
                اعتماد
              </button>
              <button
                onClick={() => review("reject")}
                disabled={busy}
                className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-sm font-medium rounded-lg transition-colors"
              >
                <XCircle className="w-4 h-4" />
                رفض
              </button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label htmlFor="nabd-exempt-cap" className="text-xs font-semibold text-slate-700">
              سقف الإعفاء حتى
            </label>
            <input
              id="nabd-exempt-cap"
              type="time"
              value={capInput}
              onChange={(event) => setCapInput(event.target.value)}
              disabled={busy}
              className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 disabled:opacity-50"
            />
            <p className="text-[11px] text-slate-500">
              المقترح من النظام قابل للتعديل — اتركه فارغاً لإعفاء كل المتأخرين (السلوك السابق).
              {miniThresholdMinutes !== null
                ? ` لا يمكن أن يسبق ${formatMinutesShort(miniThresholdMinutes)}.`
                : ""}
            </p>
            {previewExempt !== null && previewStillLate !== null ? (
              <p className="w-full text-xs text-slate-700">
                عند هذا السقف: <span className="font-bold text-purple-700">يُعفى {previewExempt}</span> ·{" "}
                <span className="font-bold text-red-600">يبقى متأخراً {previewStillLate}</span> من {totalLateForPreview} متأخراً
              </p>
            ) : capUnusable ? (
              <p className="w-full text-xs font-semibold text-red-600">
                {capBelowThreshold
                  ? `سقف الإعفاء لا يمكن أن يكون قبل نهاية فترة السماح (${miniThresholdMinutes !== null ? formatMinutesShort(miniThresholdMinutes) : ""})`
                  : "وقت سقف الإعفاء غير صحيح"}
              </p>
            ) : null}
          </div>
          {miniBuckets.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-semibold text-slate-600 mb-1">توزيع أوقات الوصول في يوم الاقتراح</p>
              <svg viewBox={`0 0 ${MINI_W} ${MINI_H}`} style={{ height: 120, width: "100%" }} role="img" aria-label="توزيع أوقات الوصول في يوم الاقتراح">
                <defs>
                  <pattern id="exemptHatchMini" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="6" height="6" fill="#f59e0b" />
                    <rect width="3" height="6" fill="#fde68a" />
                  </pattern>
                </defs>
                <line x1={MINI_PAD_L} y1={MINI_PAD_T + miniPlotH} x2={MINI_W - MINI_PAD_R} y2={MINI_PAD_T + miniPlotH} stroke="#94a3b8" strokeWidth="1" />
                <text x={MINI_PAD_L - 4} y={MINI_PAD_T + 4} textAnchor="end" fontSize="10" fill="#64748b">{miniMax}</text>
                {miniBuckets.map((bucket, i) => {
                  const x = MINI_PAD_L + i * miniBucketW;
                  const normalCount = bucket.count - bucket.lateCount;
                  const normalH = (normalCount / miniMax) * miniPlotH;
                  const lateH = (bucket.lateCount / miniMax) * miniPlotH;
                  const baseY = MINI_PAD_T + miniPlotH;
                  return (
                    <g key={bucket.startMinutes}>
                      {normalCount > 0 && (
                        <rect x={x + 1} y={baseY - normalH - lateH} width={Math.max(1, miniBucketW - 2)} height={normalH} fill="#2563eb" />
                      )}
                      {bucket.lateCount > 0 && (
                        <rect x={x + 1} y={baseY - normalH - lateH} width={Math.max(1, miniBucketW - 2)} height={lateH} fill="url(#exemptHatchMini)" />
                      )}
                    </g>
                  );
                })}
                {miniThresholdX !== null && (
                  <>
                    <line x1={miniThresholdX} y1={MINI_PAD_T - 2} x2={miniThresholdX} y2={MINI_PAD_T + miniPlotH} stroke="#b91c1c" strokeWidth="1.5" strokeDasharray="4 3" />
                    <text x={Math.min(Math.max(miniThresholdX, MINI_PAD_L + 20), MINI_W - MINI_PAD_R - 20)} y={MINI_PAD_T - 4} textAnchor="middle" fontSize="10" fontWeight="600" fill="#b91c1c">
                      {miniThresholdMinutes !== null ? formatMinutesShort(miniThresholdMinutes) : ""}
                    </text>
                  </>
                )}
                {miniBuckets.map((bucket, i) =>
                  i % miniLabelEvery === 0 ? (
                    <text key={`mini-label-${bucket.startMinutes}`} x={MINI_PAD_L + i * miniBucketW + miniBucketW / 2} y={MINI_H - 4} textAnchor="middle" fontSize="10" fill="#64748b">
                      {formatMinutesShort(bucket.startMinutes)}
                    </text>
                  ) : null
                )}
              </svg>
              <p className="text-[11px] text-slate-500 mt-1">
                الأزرق: وصول في الوقت · المظلل: متأخرون (يُعفى من وصل عند السقف أو قبله إن اعتُمد اليوم) · الخط: بداية الدوام + السماح
              </p>
              {miniChart && suggestion && miniChart.date === suggestion.date && (
                <p className="text-[11px] text-slate-600 mt-1">
                  ذكر السبب{" "}
                  {miniChart.lateArrivalMinutes.length - miniChart.lateReasonCounts.EMPTY} من{" "}
                  {miniChart.lateArrivalMinutes.length} متأخرين —{" "}
                  {LATE_REASON_OPTIONS.map((option) => `${option.label} ${miniChart.lateReasonCounts[option.value]}`).join(" · ")}
                  {" "}· بدون سبب {miniChart.lateReasonCounts.EMPTY}
                </p>
              )}
            </div>
          )}
          {message && (
            <p className="text-xs text-slate-600 mt-3 border-t border-purple-100 pt-2">
              {message}
            </p>
          )}
        </div>
      ) : (
        <p className="mt-4 text-sm text-slate-500">
          لا يوجد اقتراح حالياً — لا شيء يستدعي المراجعة اليوم.
        </p>
      )}

      <div className="mt-5">
        <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-2 mb-2">
          <Sparkles className="w-4 h-4 text-amber-500" />
          آخر 5 أيام استثنائية معتمدة
        </h3>
        {recentApproved.length === 0 ? (
          <p className="text-xs text-slate-400">لا توجد أيام معتمدة بعد.</p>
        ) : (
          <ul className="space-y-1">
            {recentApproved.map((day) => (
              <li
                key={day.date}
                className="flex items-center justify-between text-sm bg-slate-50 rounded-lg px-3 py-2"
              >
                <span className="text-slate-700">{formatDateAr(day.date)}</span>
                <span className="text-xs text-slate-500">
                  {Math.round(day.lateRatio * 100)}% تأخير —{" "}
                  <span className="text-purple-700 font-medium">
                    تأخير مُعفى: يوم استثنائي
                    {typeof day.exemptUntilMinutes === "number"
                      ? ` حتى ${formatMinutesShort(day.exemptUntilMinutes)}`
                      : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
