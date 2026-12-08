"use client";

import { useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { RefreshCw, Users, UserX, AlertCircle, Activity } from 'lucide-react';
import { formatArabicDate, formatClockTime } from '@/lib/format';
import { lateReasonLabel } from '@/lib/late-reason';

interface AttendanceStats {
  presentToday: number;
  absentToday: number;
  lateToday: number;
  outWithoutIn: number;
  missingCheckout: number;
  totalEmployees: number;
  recentCheckIns: Array<{
    id: string;
    userName: string;
    department: string;
    time: string;
    type: string;
    lateReason?: string | null;
  }>;
}

const DEFAULT_LOGO_URL = '/logo.png';

/** الشعار يُقبل فقط رابط http(s) أو مساراً نسبياً يبدأ بـ / (بلا مسارات ملفات/Windows) */
function isSafeLogoUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  if (!s || /[\\\s]/.test(s)) return false;
  if (s.startsWith('/')) return !s.startsWith('//');
  try {
    const url = new URL(s);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export default function DynamicScanner({
  className = "",
  variant = "full",
}: {
  className?: string;
  // full: شاشة المراقبة الداخلية للأدمن (إحصائيات + آخر الدخول) — live-monitor
  // screen: شاشة العرض العامة بتوكن الشاشة — شعار+اسم+QR+ساعة فقط، بلا أي إحصائيات
  variant?: "full" | "screen";
}) {
  const isScreen = variant === "screen";
  const [token, setToken] = useState<string>('');
  const [stats, setStats] = useState<AttendanceStats>({
    presentToday: 0,
    absentToday: 0,
    lateToday: 0,
    outWithoutIn: 0,
    missingCheckout: 0,
    totalEmployees: 0,
    recentCheckIns: []
  });
  const [isLoading, setIsLoading] = useState(false);
  const [tokenError, setTokenError] = useState<string>('');
  // mounted عبر useSyncExternalStore: false على السيرفر/أول رندر ثم true بعد الهيدريشن (بلا setState في effect)
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
  // وضع الشاشة العامة: اسم الشركة وشعارها وساعة حية
  const [companyName, setCompanyName] = useState('شركة الاتحاد');
  const [logoUrl, setLogoUrl] = useState<string>(DEFAULT_LOGO_URL);
  const [now, setNow] = useState<Date>(new Date());

  // توكن شاشة العرض العامة (?screen=...) — يُرسل كـ header بدل جلسة أدمن
  const getScreenToken = (): string | null => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('screen');
  };

  const fetchToken = useCallback(async () => {
    setIsLoading(true);
    setTokenError('');
    try {
      const screenToken = getScreenToken();
      const response = await fetch('/api/attendance/generate-token', {
        headers: screenToken ? { 'x-screen-token': screenToken } : undefined,
      });

      if (response.ok) {
        const data = await response.json();
        if (data.token) {
          setToken(data.token);
        } else {
          setTokenError('No token received');
        }
      } else if (response.status === 401 || response.status === 403) {
        setTokenError('انتهت صلاحية رابط الشاشة — أعد توليد الرابط من الإعدادات');
      } else {
        setTokenError('Failed to generate token');
      }
    } catch (error) {
      console.error('Error fetching token:', error);
      setTokenError('Network error');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const fetchStats = useCallback(async () => {
    try {
      const screenToken = getScreenToken();
      const response = await fetch('/api/dashboard/stats', {
        headers: screenToken ? { 'x-screen-token': screenToken } : undefined,
      });
      if (response.ok) {
        const data = await response.json();
        setStats({
          presentToday: data.presentToday || 0,
          absentToday: data.absentToday || 0,
          lateToday: data.lateToday || 0,
          outWithoutIn: data.outWithoutIn || 0,
          missingCheckout: data.missingCheckout || 0,
          totalEmployees: data.totalEmployees || 0,
          recentCheckIns: data.recentCheckIns || []
        });
      }
    } catch (error) {
      console.error('Error fetching stats:', error);
    }
  }, []);

  // وضع الشاشة العامة فقط: اسم الشركة والشعار (البيانات العامة الدنيا المسموحة بالتوكن)
  const fetchCompanyInfo = useCallback(async () => {
    try {
      const screenToken = getScreenToken();
      const response = await fetch('/api/company-settings', {
        headers: screenToken ? { 'x-screen-token': screenToken } : undefined,
      });
      if (!response.ok) return;
      const data = await response.json();
      if (typeof data?.settings?.companyName === 'string' && data.settings.companyName.trim()) {
        setCompanyName(data.settings.companyName);
      }
      setLogoUrl(isSafeLogoUrl(data?.settings?.logoUrl) ? data.settings.logoUrl : DEFAULT_LOGO_URL);
    } catch {
      // نُبقي القيم الافتراضية عند تعذّر الجلب
    }
  }, []);

  useEffect(() => {
    if (!mounted) return;

    if (isScreen) {
      // وضع الشاشة العامة: لا طلبات إحصائيات إطلاقاً من هذه الصفحة.
      // رابط التفعيل ?screen=TOKEN يُستعمل مرة واحدة: يُستبدل بكوكي httpOnly
      // ثم يُحذف المعامل من الشريط (history.replaceState) فلا يعاد استعماله.
      let disposed = false;
      const clockInterval = setInterval(() => setNow(new Date()), 1000);
      let tokenInterval: ReturnType<typeof setInterval> | null = null;
      (async () => {
        const linkToken = getScreenToken();
        if (linkToken) {
          try {
            const exchangeRes = await fetch('/api/attendance/screen-token/exchange', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-screen-token': linkToken },
              body: JSON.stringify({ token: linkToken }),
            });
            if (disposed) return;
            if (!exchangeRes.ok) {
              setTokenError('رابط الشاشة غير صالح أو مستخدم مسبقاً');
              return;
            }
            const url = new URL(window.location.href);
            url.searchParams.delete('screen');
            window.history.replaceState({}, '', url.toString());
          } catch {
            if (disposed) return;
            setTokenError('تعذّر تفعيل رابط الشاشة');
            return;
          }
        }
        if (disposed) return;
        fetchCompanyInfo();
        fetchToken();
        tokenInterval = setInterval(fetchToken, 10000);
      })();
      return () => {
        disposed = true;
        clearInterval(clockInterval);
        if (tokenInterval) clearInterval(tokenInterval);
      };
    }

    // Initial fetch — جلب خارجي عند التحميل: fetchToken يضبط حالة التحميل قبل الطلب عمداً
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchToken();
    fetchStats();
    const statsInterval = setInterval(fetchStats, 5000);
    const tokenInterval = setInterval(fetchToken, 10000);

    return () => {
      clearInterval(statsInterval);
      clearInterval(tokenInterval);
    };
  }, [mounted, fetchToken, fetchStats, fetchCompanyInfo, isScreen]);

  if (!mounted) {
    return (
      <div className={`bg-[#f8fafc] min-h-screen p-8 ${className}`}>
        <div className="flex items-center justify-center h-full">
          <div className="text-[#475569]">Loading...</div>
        </div>
      </div>
    );
  }

  if (isScreen) {
    return (
      <div className={`bg-[#f8fafc] min-h-screen p-8 ${className}`}>
        <div className="flex flex-col items-center mt-6">
          {/* eslint-disable-next-line @next/next/no-img-element -- شعار خارجي بلا إعدادات next/image */}
          <img src={logoUrl} alt={companyName} className="h-24 w-auto object-contain" />
          <h1 className="text-4xl font-black text-[#1e293b] mt-4">{companyName}</h1>
          <p className="text-2xl font-bold text-[#475569] mt-4" dir="ltr">
            {formatClockTime(now)}
          </p>
          <p className="text-lg text-[#475569]">
            {formatArabicDate(now)}
          </p>
        </div>

        <div className="flex flex-col items-center mt-8">
          <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-8">
            <div className="bg-slate-50 p-4 rounded-lg border border-slate-200">
              {token ? (
                <QRCodeSVG value={token} size={450} level="H" includeMargin={true} />
              ) : (
                <div className="flex flex-col items-center justify-center h-[200px] text-center">
                  <p className="text-blue-600 animate-pulse mb-2">
                    {isLoading ? 'جاري توليد الكود...' : 'فشل تحميل الكود'}
                  </p>
                  {tokenError && <p className="text-red-500 text-sm">{tokenError}</p>}
                  {!isLoading && !token && (
                    <button
                      onClick={fetchToken}
                      className="mt-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                    >
                      إعادة المحاولة
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <p className="mt-6 text-2xl font-bold text-[#1e293b]">امسح الرمز لتسجيل حضورك</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`bg-[#f8fafc] min-h-screen p-8 ${className}`}>
      <div className="text-right mt-10">
        <h1 className="text-5xl font-black text-[#1e293b]">المراقب المباشر</h1>
        <p className="text-xl text-[#475569] mt-3">شاشة عرض الباركود لتسجيل الحضور</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 flex items-center justify-between">
          <div>
            <p className="text-green-600 text-lg font-bold">الحاضرون اليوم</p>
            <p className="text-4xl font-bold text-green-700">{stats.presentToday}</p>
          </div>
          <Users className="w-10 h-10 text-green-600" />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 flex items-center justify-between">
          <div>
            <p className="text-red-600 text-lg font-bold">الغائبون اليوم</p>
            <p className="text-4xl font-bold text-red-700">{stats.absentToday}</p>
          </div>
          <UserX className="w-10 h-10 text-red-600" />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 flex items-center justify-between">
          <div>
            <p className="text-amber-600 text-lg font-bold">المتأخرون اليوم</p>
            <p className="text-4xl font-bold text-amber-700">{stats.lateToday}</p>
          </div>
          <AlertCircle className="w-10 h-10 text-amber-600" />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 flex items-center justify-between">
          <div>
            <p className="text-amber-600 text-lg font-bold">خروج بلا دخول</p>
            <p className="text-4xl font-bold text-amber-700">{stats.outWithoutIn}</p>
          </div>
          <AlertCircle className="w-10 h-10 text-amber-600" />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 flex items-center justify-between">
          <div>
            <p className="text-amber-600 text-lg font-bold">لم يسجّل انصرافه</p>
            <p className="text-4xl font-bold text-amber-700">{stats.missingCheckout}</p>
          </div>
          <AlertCircle className="w-10 h-10 text-amber-600" />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 flex items-center justify-between">
          <div>
            <p className="text-blue-600 text-lg font-bold">إجمالي الموظفين</p>
            <p className="text-4xl font-bold text-blue-700">{stats.totalEmployees}</p>
          </div>
          <Activity className="w-10 h-10 text-blue-600" />
        </div>
      </div>

      <div className="flex flex-col items-center mt-8">
        <div className="relative">
          <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-8 max-w-[450x]">
            <div className="bg-slate-50 p-4 rounded-lg border border-slate-200">
              {token ? (
                <QRCodeSVG
                  value={token}
                  size={450}
                  level="H"
                  includeMargin={true}
                />
              ) : (
                <div className="flex flex-col items-center justify-center h-[200px] text-center">
                  <p className="text-blue-600 animate-pulse mb-2">
                    {isLoading ? 'جاري توليد الكود...' : 'فشل تحميل الكود'}
                  </p>
                  {tokenError && (
                    <p className="text-red-500 text-sm">{tokenError}</p>
                  )}
                  {!isLoading && !token && (
                    <button
                      onClick={fetchToken}
                      className="mt-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                    >
                      إعادة المحاولة
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mt-8 flex justify-center">
          <button
            onClick={fetchToken}
            disabled={isLoading}
            className="flex items-center gap-3 px-8 py-4 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-800 text-white font-bold text-lg rounded-lg transition-colors shadow-lg"
          >
            <RefreshCw className={`w-6 h-6 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isLoading ? 'جاري التحديث...' : 'تحديث الكود'}</span>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-8">
        <h2 className="text-2xl font-bold mb-6 text-[#1e293b]">تسجيلات الدخول المباشرة</h2>
        <div className="space-y-3 max-h-80 overflow-y-auto">
          {stats.recentCheckIns.map((checkIn) => (
            <div
              key={checkIn.id}
              className="flex items-center justify-between p-4 bg-slate-50 rounded-lg border border-slate-200"
            >
              <div className="flex items-center gap-4">
                <div className="w-3 h-3 bg-green-500 rounded-full animate-pulse"></div>
                <div>
                  <p className="font-bold text-[#1e293b] text-lg">{checkIn.userName}</p>
                  <p className="text-[#475569]">{checkIn.department}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-blue-600 font-medium">{checkIn.time}</p>
                <p className="text-slate-500 text-sm">{checkIn.type}</p>
                {checkIn.type === 'IN' && (
                  <p className="text-amber-700 text-xs font-medium">
                    السبب: {checkIn.lateReason ? lateReasonLabel(checkIn.lateReason) : '—'}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
