"use client";

import { useEffect, useState } from "react";
import { TrendingUp } from "lucide-react";

// بطاقة "ملاحظات مبكرة" (نبض — الطبقة الثالثة): تغيّر هادئ في وسيط وصول الموظف
// خلال الأسبوعين الماضيين مقابل الشهر الذي قبله، بعد تعديل أثر الفريق.
// للمدير فقط — تختفي بصمت لغير الأدمن (403). صياغة رعائية بلا ألوان حمراء.

interface DriftNote {
  employeeId: number;
  employeeName: string;
  date: string;
  medianPrior: number | null;
  medianRecent: number | null;
  medianPriorTime: string | null;
  medianRecentTime: string | null;
  adjShiftMinutes: number | null;
}

interface DriftPayload {
  date: string | null;
  notes: DriftNote[];
  summary: {
    evaluated: number;
    insufficient: number;
    teamDriftUsed: boolean;
  };
}

export default function NabdDriftCard() {
  const [data, setData] = useState<DriftPayload | null>(null);
  const [visible, setVisible] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/nabd/drift", { cache: "no-store" });
        if (cancelled) return;
        if (res.status === 401 || res.status === 403) {
          setVisible(false);
          return;
        }
        if (!res.ok) {
          // خطأ خادم/شبكة: البطاقة تبقى ظاهرة برسالة خطأ وإعادة محاولة (لا تختفي)
          setLoadError(true);
          setVisible(true);
          return;
        }
        const json: DriftPayload = await res.json();
        if (cancelled) return;
        setData(json);
        setVisible(true);
      } catch {
        if (!cancelled) {
          setLoadError(true);
          setVisible(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (loadError) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 mb-8">
        <h2 className="text-lg font-bold text-[#1e293b] mb-1">ملاحظات مبكرة</h2>
        <p className="text-sm text-slate-600 mt-3">تعذّر تحميل الملاحظات المبكرة الآن.</p>
        <button
          type="button"
          onClick={() => {
            setLoadError(false);
            setAttempt((a) => a + 1);
          }}
          className="mt-3 px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium rounded-lg"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!visible || !data) return null;

  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 mb-8">
      <div className="flex items-center gap-3 mb-1">
        <div className="w-10 h-10 bg-teal-50 rounded-xl flex items-center justify-center">
          <TrendingUp className="w-5 h-5 text-teal-600" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-[#1e293b]">ملاحظات مبكرة</h2>
          <p className="text-xs text-slate-500">
            تغيّر هادئ في وقت الوصول خلال الأسبوعين الماضيين — للمدير فقط
          </p>
        </div>
      </div>

      {data.date && (
        <p className="mt-3 text-xs text-slate-500">
          آخر يوم مُقيَّم: <span dir="ltr">{data.date}</span>
        </p>
      )}

      {data.notes.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">لا تغيّرات ملحوظة في إيقاع الفريق.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {data.notes.map((note) => (
            <li
              key={note.employeeId}
              className="text-sm text-slate-700 bg-slate-50 rounded-lg px-4 py-3"
            >
              لوحظ تغيّر هادئ في وقت وصول{" "}
              <span className="font-semibold text-slate-800">{note.employeeName}</span> خلال
              الأسبوعين الماضيين
              {note.medianPriorTime && note.medianRecentTime && (
                <>
                  : من حوالي <span dir="ltr">{note.medianPriorTime}</span> إلى حوالي{" "}
                  <span dir="ltr">{note.medianRecentTime}</span>
                </>
              )}
              . ربما يستحق سؤالاً ودياً.
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
