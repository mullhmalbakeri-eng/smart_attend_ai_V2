"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Users, UserCheck, ClipboardCheck, Plus, FileText, Activity, RefreshCw, AlertTriangle, Clock } from "lucide-react";
import useSWR from 'swr';
import NabdPulseCard from "./components/NabdPulseCard";
import NabdRhythmCard from "./components/NabdRhythmCard";
import NabdDriftCard from "./components/NabdDriftCard";
import { formatArabicDateShort, formatClockTime, formatNumber } from "@/lib/format";
import { lateReasonLabel } from "@/lib/late-reason";

const STATUS_LABELS: Record<string, string> = {
  LATE: 'متأخر',
  ON_TIME: 'في الوقت',
  EARLY_LEAVE: 'انصراف مبكر',
};

async function fetcher(url: string) {
  const response = await fetch(url);
  if (!response.ok) {
    let message = `Request failed: ${response.status}`;
    try {
      const data = await response.json();
      if (typeof data?.error === 'string') message = data.error;
    } catch {
      // لا يُخفى فشل HTTP خلف JSON فارغ
    }
    throw new Error(message);
  }
  const data = await response.json();
  if (data && typeof data === 'object' && typeof data.error === 'string') {
    throw new Error(data.error);
  }
  return data;
}

export default function Dashboard() {
  const router = useRouter();
  const [isMounted, setIsMounted] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(new Date());
  const [swrError, setSwrError] = useState<string | null>(null);

  // Fix: Always set mounted after delay to ensure client-side hydration
  useEffect(() => {
    const timer = setTimeout(() => {
      setIsMounted(true);
      setLastRefresh(new Date());
    }, 100);
    return () => clearTimeout(timer);
  }, []);

  // Stable SWR configuration - DISABLE AUTO REFRESH
  const { data: stats, isLoading, mutate } = useSWR(
    isMounted ? '/api/dashboard/stats' : null, 
    fetcher, 
    {
      refreshInterval: 30000, // تحديث تلقائي كل 30 ثانية
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 0, // بلا منع تكرار — حتى يمر التحديث الدوري كل 30 ثانية فعلياً
      onSuccess: () => {
        setLastRefresh(new Date());
        setSwrError(null);
      },
      onError: (err) => {
        setSwrError("فشل تحديث الإحصائيات");
        console.error("Dashboard error:", err);
      }
    }
  );

  const handleAddEmployee = () => {
    if (isMounted) {
      router.push('/dashboard/users');
    }
  };

  const handleRefresh = async () => {
    if (!isMounted) return;
    await mutate();
    setLastRefresh(new Date());
  };

  const canShowStats = !isLoading && !swrError && !!stats;
  const formatStat = (value: unknown) =>
    canShowStats && typeof value === 'number' && Number.isFinite(value) ? formatNumber(value) : '—';

  // التاريخ المعروض من الخادم (مفتاح يوم محلي) مقابل اليوم الفعلي عند العميل
  const shownDateKey = typeof stats?.date === 'string' ? stats.date : null;
  const todayKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
  const shownDateLabel = shownDateKey ? formatArabicDateShort(new Date(`${shownDateKey}T00:00:00`)) : '—';
  // المستبدل مستبعد خادمياً من recentCheckIns، ويُستبعد هنا أيضاً دفاعاً ثانياً
  const recentCheckIns: Array<{ id: string; userName: string; department: string; time: string; type: string; status: string; isSuperseded?: boolean; isCorrection?: boolean; lateReason?: string | null }> =
    Array.isArray(stats?.recentCheckIns)
      ? stats.recentCheckIns.filter((checkIn: { isSuperseded?: boolean }) => !checkIn.isSuperseded)
      : [];

  if (!isMounted) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="text-lg text-slate-900">جاري التحميل...</div>
      </div>
    );
  }

  return (
    <div className="bg-[#f8fafc] min-h-screen p-6 md:p-8">
      {/* Error Message */}
      {swrError && (
        <div className="mb-6 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
          <p className="text-yellow-800">⚠️ {swrError}</p>
          <p className="text-sm text-yellow-600 mt-1">جرب تحديث الصفحة</p>
        </div>
      )}

      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-[#1e293b] mb-2">لوحة التحكم</h1>
        <p className="text-[#475569]">نظرة عامة على إحصائيات الحضور والنشاط</p>
      </div>

      {/* Refresh Button */}
      <div className="flex justify-end mb-6">
        <button
          onClick={handleRefresh}
          disabled={isLoading}
          className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-lg shadow-sm hover:bg-slate-50 transition-colors disabled:opacity-50 relative z-50"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          تحديث البيانات
        </button>
      </div>

      {/* Last Refresh Time */}
      <div className="text-left text-sm text-[#475569] mb-2">
        آخر تحديث: {formatClockTime(lastRefresh)}
      </div>

      {/* التاريخ المعروض وتمييزه عن اليوم الفعلي */}
      <div className="text-sm text-[#475569] mb-6">
        التاريخ المعروض: {shownDateLabel}
      </div>
      {shownDateKey && shownDateKey !== todayKey && (
        <div className="mb-6 p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800" role="alert">
          تنبيه: البيانات المعروضة ليوم {shownDateLabel} وليست اليوم الفعلي.
        </div>
      )}

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-6 mb-8">
        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-600 mb-1">إجمالي الموظفين</p>
              <p className="text-3xl font-bold text-slate-900">
                {formatStat(stats?.totalEmployees)}
              </p>
            </div>
            <div className="w-12 h-12 bg-blue-50 rounded-lg flex items-center justify-center">
              <Users className="w-6 h-6 text-blue-600" />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-600 mb-1">الحضور اليوم</p>
              <p className="text-3xl font-bold text-green-600">
                {formatStat(stats?.presentToday)}
              </p>
            </div>
            <div className="w-12 h-12 bg-green-50 rounded-lg flex items-center justify-center">
              <UserCheck className="w-6 h-6 text-green-600" />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-600 mb-1">الغياب اليوم</p>
              <p className="text-3xl font-bold text-red-600">
                {formatStat(stats?.absentToday)}
              </p>
            </div>
            <div className="w-12 h-12 bg-red-50 rounded-lg flex items-center justify-center">
              <ClipboardCheck className="w-6 h-6 text-red-600" />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-600 mb-1">المتأخرون اليوم</p>
              <p className="text-3xl font-bold text-amber-600">
                {formatStat(stats?.lateToday)}
              </p>
            </div>
            <div className="w-12 h-12 bg-amber-50 rounded-lg flex items-center justify-center">
              <Clock className="w-6 h-6 text-amber-600" />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-600 mb-1">لم يسجّل انصرافه</p>
              <p className="text-3xl font-bold text-amber-600">
                {formatStat(stats?.missingCheckout)}
              </p>
            </div>
            <div className="w-12 h-12 bg-amber-50 rounded-lg flex items-center justify-center">
              <AlertTriangle className="w-6 h-6 text-amber-600" />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-600 mb-1">معدل الحضور</p>
              <p className="text-3xl font-bold text-slate-900">
                {canShowStats && typeof stats?.attendanceToday === 'number'
                    ? `${formatNumber(stats.attendanceToday)}%`
                    : '—'}
              </p>
            </div>
            <div className="w-12 h-12 bg-amber-50 rounded-lg flex items-center justify-center">
              <Activity className="w-6 h-6 text-amber-600" />
            </div>
          </div>
        </div>
      </div>

      {/* آخر التسجيلات من recentCheckIns — المستبدل مستبعد */}
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 mb-8">
        <h2 className="text-xl font-bold text-[#1e293b] mb-4">آخر التسجيلات</h2>
        {recentCheckIns.length === 0 ? (
          <p className="text-slate-500 text-sm">لا توجد تسجيلات اليوم بعد.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {recentCheckIns.map((checkIn) => (
              <li key={checkIn.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span className="font-medium text-slate-800">{checkIn.userName}</span>
                <span className="text-slate-500">{checkIn.department || '—'}</span>
                <span className="text-slate-700">{checkIn.time}</span>
                <span className="text-slate-700">{checkIn.type === 'IN' ? 'دخول' : 'خروج'}</span>
                <span className="text-slate-700">{STATUS_LABELS[checkIn.status] || checkIn.status}</span>
                <span className="text-slate-500">
                  السبب: {checkIn.lateReason ? lateReasonLabel(checkIn.lateReason) : '—'}
                  {checkIn.isCorrection ? ' · تصحيح معتمد' : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* نبض الشركة — اقتراح يوم استثنائي (للأدمن) */}
      <NabdPulseCard />

      {/* نبض — الطبقة الثانية: إيقاع الموظف الشخصي (للأدمن) */}
      <NabdRhythmCard />

      {/* نبض — الطبقة الثالثة: ملاحظات مبكرة (للأدمن) */}
      <NabdDriftCard />

      {/* Quick Actions Section */}
      <div className="mt-10">
        <h2 className="text-xl font-bold text-[#1e293b] mb-4">الإجراءات السريعة</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <button 
            onClick={handleAddEmployee}
            className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 cursor-pointer hover:shadow-lg transition-all hover:-translate-y-1 text-right"
          >
            <div className="flex items-center gap-4">
              <div className="p-4 bg-blue-100 rounded-xl">
                <Plus className="w-6 h-6 text-blue-600" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[#1e293b]">إضافة موظف جديد</h3>
                <p className="text-sm text-[#475569] mt-1">تسجيل موظف في النظام</p>
              </div>
            </div>
          </button>
          
          <button 
            onClick={() => router.push('/dashboard/scan')}
            className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 cursor-pointer hover:shadow-lg transition-all hover:-translate-y-1 text-right"
          >
            <div className="flex items-center gap-4">
              <div className="p-4 bg-green-100 rounded-xl">
                <UserCheck className="w-6 h-6 text-green-600" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[#1e293b]">تسجيل حضور</h3>
                <p className="text-sm text-[#475569] mt-1">مسح QR أو تسجيل يدوي</p>
              </div>
            </div>
          </button>
          
          <button 
            onClick={() => router.push('/dashboard/reports')}
            className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 cursor-pointer hover:shadow-lg transition-all hover:-translate-y-1 text-right"
          >
            <div className="flex items-center gap-4">
              <div className="p-4 bg-amber-100 rounded-xl">
                <FileText className="w-6 h-6 text-amber-600" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[#1e293b]">التقارير</h3>
                <p className="text-sm text-[#475569] mt-1">عرض وتحميل التقارير</p>
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* ID Card Modal */}
    </div>
  );
}
