"use client";

import { useEffect, useState } from "react";
import { Clock, HeartPulse } from "lucide-react";
import { formatDurationMinutes } from "@/lib/format";
import { lateReasonLabel } from "@/lib/late-reason";

// بطاقة "إيقاع الموظف الشخصي" (نبض — الطبقة الثانية): تقارن وصول كل موظف اليوم
// بنمطه الشخصي بعد تعديل أثر الفريق في ذلك اليوم. للمدير فقط — تختفي بصمت لغير
// الأدمن (403). صياغة داعمة لا اتهامية، بلا إشعارات وبلا ألوان حمراء.

interface PersonalNote {
  employeeId: number;
  employeeName: string;
  date: string;
  arrivalMinutes: number | null;
  medianMinutes: number | null;
  medianTime: string | null;
  deviationMinutes: number | null;
  adjustedMinutes: number | null;
  z: number | null;
  unusualCountRecent: number;
  repeat: boolean;
  lateReason?: string | null;
}

interface RepeatEntry {
  employeeId: number;
  employeeName: string;
  unusualCount: number;
  unusualDates: string[];
}

interface PersonalPayload {
  date: string;
  provisional: boolean;
  exceptionalDay: boolean;
  notes: PersonalNote[];
  repeat: RepeatEntry[];
  summary: {
    evaluated: number;
    insufficient: number;
    teamShiftUsed: boolean;
  };
}

function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function NabdRhythmCard() {
  const [data, setData] = useState<PersonalPayload | null>(null);
  const [visible, setVisible] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // true عندما قيّمنا آخر يوم فيه حضور بدل اليوم (لا دخول اليوم في القاعدة)
  const [usingLatestAttendanceDate, setUsingLatestAttendanceDate] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // آخر يوم فيه حضور (نفس منطق /api/attendance/latest-date): إن لم يوجد أي
        // دخول اليوم، قيّم ذلك اليوم واعرضه بوضوح بدل ملاحظات فارغة عن يوم بلا حضور.
        const todayKey = localDateKey(new Date());
        let targetDate: string | null = null;
        let usingLatest = false;
        try {
          const latestRes = await fetch("/api/attendance/latest-date", { cache: "no-store" });
          if (latestRes.status === 401 || latestRes.status === 403) {
            if (!cancelled) setVisible(false);
            return;
          }
          if (latestRes.ok) {
            const latestJson: { date: string | null } = await latestRes.json();
            if (latestJson.date && latestJson.date !== todayKey) {
              targetDate = latestJson.date;
              usingLatest = true;
            }
          }
        } catch {
          // تعذّر جلب آخر يوم حضور — نكمل بتقييم اليوم الافتراضي
        }
        if (cancelled) return;

        const url = targetDate ? `/api/nabd/personal?date=${targetDate}` : "/api/nabd/personal";
        const res = await fetch(url, { cache: "no-store" });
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
        const json: PersonalPayload = await res.json();
        if (cancelled) return;
        setData(json);
        // التاريخ المعروض فعلياً هو المرجع: إن كان غير اليوم فهو آخر يوم حضور
        setUsingLatestAttendanceDate(usingLatest || json.date !== todayKey);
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
        <h2 className="text-lg font-bold text-[#1e293b] mb-1">إيقاع الموظف الشخصي</h2>
        <p className="text-sm text-slate-600 mt-3">تعذّر تحميل ملاحظات الإيقاع الآن.</p>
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

  const repeatOnly = data.repeat.filter(
    (r) => !data.notes.some((n) => n.employeeId === r.employeeId)
  );
  const hasNothing = data.notes.length === 0 && data.repeat.length === 0 && !data.exceptionalDay;

  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 mb-8">
      <div className="flex items-center gap-3 mb-1">
        <div className="w-10 h-10 bg-teal-50 rounded-xl flex items-center justify-center">
          <HeartPulse className="w-5 h-5 text-teal-600" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-[#1e293b]">إيقاع الموظف الشخصي</h2>
          <p className="text-xs text-slate-500">
            مقارنة بموعد كل موظف المعتاد، بعد تعديل أثر الفريق في ذلك اليوم — للمدير فقط
          </p>
        </div>
      </div>

      {data.provisional && (
        <p className="mt-3 text-xs text-slate-500">
          اليوم لم ينتهِ بعد — هذه ملاحظات أولية قد تتغيّر بنهاية الدوام.
        </p>
      )}

      {usingLatestAttendanceDate && (
        <p className="mt-3 text-xs text-slate-500">
          آخر يوم فيه حضور: <span dir="ltr">{data.date}</span>
        </p>
      )}

      {data.exceptionalDay ? (
        <p className="mt-4 text-sm text-slate-600 bg-slate-50 rounded-lg px-4 py-3">
          اليوم المُقيَّم معتمد استثنائياً، لذلك لا ملاحظات على الإيقاع الشخصي فيه.
        </p>
      ) : hasNothing ? (
        <p className="mt-4 text-sm text-slate-600">
          {data.summary.evaluated > 0
            ? `فُحص ${data.summary.evaluated} موظفاً مقابل نمطهم الشخصي، لم يظهر انحراف واضح${
                usingLatestAttendanceDate ? " في آخر يوم حضور" : " اليوم"
              }.`
            : usingLatestAttendanceDate
              ? "لا ملاحظات على إيقاع الفريق في آخر يوم حضور."
              : "لا ملاحظات على إيقاع الفريق اليوم."}
        </p>
      ) : (
        <>
          {data.notes.length > 0 && (
            <ul className="mt-4 space-y-3">
              {data.notes.map((note) => {
                const minutesLate = Math.round(
                  note.adjustedMinutes ?? note.deviationMinutes ?? 0
                );
                return (
                  <li
                    key={note.employeeId}
                    className="text-sm text-slate-700 bg-slate-50 rounded-lg px-4 py-3"
                  >
                    <span className="font-semibold text-slate-800">{note.employeeName}</span>{" "}
                    {usingLatestAttendanceDate ? "وصل في آخر يوم حضور" : "وصل اليوم"} قرابة{" "}
                    {formatDurationMinutes(minutesLate)} بعد موعده المعتاد
                    {note.medianTime && (
                      <> (حوالي <span dir="ltr">{note.medianTime}</span>)</>
                    )}
                    {note.repeat && (
                      <span className="block text-xs text-slate-500 mt-1">
                        تكرّر هذا الأسبوع {note.unusualCountRecent} مرات، ربما يستحق سؤالاً ودياً.
                      </span>
                    )}
                    <span className="block text-xs text-slate-500 mt-1">
                      السبب المذكور: {note.lateReason ? lateReasonLabel(note.lateReason) : "—"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {repeatOnly.length > 0 && (
            <div className="mt-4">
              <h3 className="text-sm font-semibold text-slate-700 mb-2">تكرار هذا الأسبوع</h3>
              <ul className="space-y-2">
                {repeatOnly.map((entry) => (
                  <li key={entry.employeeId} className="text-sm text-slate-600">
                    <span className="font-semibold text-slate-800">{entry.employeeName}</span> —
                    تكرّر هذا الأسبوع {entry.unusualCount} مرات، ربما يستحق سؤالاً ودياً.
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {data.summary.insufficient > 0 && (
        <p className="mt-4 flex items-center gap-2 text-xs text-slate-500 border-t border-slate-100 pt-3">
          <Clock className="w-4 h-4 text-slate-400" />
          لا يزال تاريخ {data.summary.insufficient} من الموظفين غير كافٍ بعد للحكم على إيقاعهم
          الشخصي.
        </p>
      )}
    </div>
  );
}
