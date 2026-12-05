"use client";

import { useEffect, useState } from "react";
import { Clock, HeartPulse } from "lucide-react";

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

export default function NabdRhythmCard() {
  const [data, setData] = useState<PersonalPayload | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/nabd/personal", { cache: "no-store" });
        if (cancelled) return;
        if (res.status === 401 || res.status === 403) {
          setVisible(false);
          return;
        }
        if (!res.ok) return;
        const json: PersonalPayload = await res.json();
        if (cancelled) return;
        setData(json);
        setVisible(true);
      } catch {
        // صامت: لا نعرض بطاقتك لغير الأدمن
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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

      {data.exceptionalDay ? (
        <p className="mt-4 text-sm text-slate-600 bg-slate-50 rounded-lg px-4 py-3">
          اليوم معتمد استثنائياً، لذلك لا ملاحظات على الإيقاع الشخصي اليوم.
        </p>
      ) : hasNothing ? (
        <p className="mt-4 text-sm text-slate-600">لا ملاحظات على إيقاع الفريق اليوم.</p>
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
                    وصل اليوم قرابة {minutesLate} دقيقة بعد موعده المعتاد
                    {note.medianTime && (
                      <> (حوالي <span dir="ltr">{note.medianTime}</span>)</>
                    )}
                    {note.repeat && (
                      <span className="block text-xs text-slate-500 mt-1">
                        تكرّر هذا الأسبوع {note.unusualCountRecent} مرات، ربما يستحق سؤالاً ودياً.
                      </span>
                    )}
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
