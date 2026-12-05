"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, CheckCircle, XCircle, Sparkles } from "lucide-react";

// بطاقة "نبض الشركة": تعرض اقتراح اليوم الاستثنائي (اقتراح فقط — لا قرار تلقائي)
// وآخر 5 أيام معتمدة. للأدمن فقط؛ تختفي بصمت لغير الأدمن (403).

interface NabdDay {
  date: string;
  scannedCount: number;
  lateCount: number;
  lateRatio: number;
  status: "SUGGESTED" | "APPROVED" | "REJECTED";
}

interface NabdPayload {
  suggestion: NabdDay | null;
  recentApproved: NabdDay[];
}

function formatDateAr(dateKey: string): string {
  try {
    return new Date(dateKey + "T00:00:00").toLocaleDateString("ar-EG", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  } catch {
    return dateKey;
  }
}

export default function NabdPulseCard() {
  const [data, setData] = useState<NabdPayload | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/nabd/days", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setVisible(false);
        return;
      }
      if (!res.ok) return;
      const json: NabdPayload = await res.json();
      setData(json);
      setVisible(true);
    } catch {
      // صامت: لا نعرض بطاقتك لغير الأدمن
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const review = async (action: "approve" | "reject") => {
    if (!data?.suggestion || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/nabd/days/${data.suggestion.date}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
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

  if (!visible || !data) return null;

  const { suggestion, recentApproved } = data;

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
                disabled={busy}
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
