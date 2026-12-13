"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Camera, X, CheckCircle, AlertCircle, ArrowRight, User, Smartphone, Calendar } from "lucide-react";
import Link from "next/link";
import { apiFetch } from '@/lib/fetcher';
import { formatArabicDateShort, formatDurationMinutes } from '@/lib/format';
import { LATE_REASON_OPTIONS, type LateReason } from '@/lib/late-reason';
import {
  CORRECTION_REASON_CATEGORIES,
  type CorrectionReasonCategory,
} from '@/lib/correction-eligibility';
import type { Html5Qrcode as Html5QrcodeType } from "html5-qrcode";

interface MyCorrection {
  id: number;
  date: string;
  type: string;
  requestedTime: string;
  inTime?: string | null;
  outTime?: string | null;
  reason: string;
  status: string;
  note: string | null;
}

function fmtHM(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function EmployeeScanPage() {
  const [isScanning, setIsScanning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [employeeName, setEmployeeName] = useState<string>("");
  const [showSuccess, setShowSuccess] = useState<boolean>(false);
  const [cameraPermission, setCameraPermission] = useState<"granted" | "denied" | "prompt" | "unknown">("unknown");
  const [isMobile, setIsMobile] = useState(false);
  const [scanTime, setScanTime] = useState<string>("");
  const [companyName, setCompanyName] = useState<string>("شركة الاتحاد");
  const [scanMessage, setScanMessage] = useState('');
  const [scanColor, setScanColor] = useState('green');
  // بطاقة التأخير: بيانات من الخادم (المدة محسوبة في الخادم من بداية الدوام)
  const [lateAttendanceId, setLateAttendanceId] = useState<number | null>(null);
  const [lateDurationMinutes, setLateDurationMinutes] = useState<number | null>(null);
  const [lateWorkStartTime, setLateWorkStartTime] = useState('');
  const [selectedLateReason, setSelectedLateReason] = useState<LateReason | null>(null);
  const [lateReasonSaved, setLateReasonSaved] = useState(false);
  const [lateReasonError, setLateReasonError] = useState('');
  // تأكيد الانصراف المبكر: الخادم يطلب التأكيد أولاً ثم يقبله في المسح التالي
  const [earlyConfirmNeeded, setEarlyConfirmNeeded] = useState(false);
  const [pendingEarlyConfirm, setPendingEarlyConfirm] = useState(false);
  // طلب تصحيح الحضور (خلال 3 أيام — يتحقق الخادم من كل القيود)
  const [corrDate, setCorrDate] = useState(() => localDateKey(new Date()));
  const [corrInTime, setCorrInTime] = useState('');
  const [corrOutTime, setCorrOutTime] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [corrCategory, setCorrCategory] = useState<CorrectionReasonCategory>('FORGOT_SCAN');
  const [corrSubmitting, setCorrSubmitting] = useState(false);
  const [showCorrPanel, setShowCorrPanel] = useState(false);
  const [eligibleDays, setEligibleDays] = useState<Array<{ date: string; problem: string }>>([]);
  const [monthlyRemaining, setMonthlyRemaining] = useState<number | null>(null);
  const [monthlyLimit, setMonthlyLimit] = useState(3);
  const [corrMessage, setCorrMessage] = useState('');
  const [corrError, setCorrError] = useState('');
  const [myCorrections, setMyCorrections] = useState<MyCorrection[]>([]);
  const [errorMessage, setErrorMessage] = useState('');
  const [showError, setShowError] = useState(false);
  const html5QrcodeRef = useRef<Html5QrcodeType | null>(null);
  const router = useRouter();

  useEffect(() => {
    // Get real user data from the server-verified session
    const loadUser = async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          setEmployeeName(data.user.name);
        } else {
          router.push(`/login?next=${encodeURIComponent('/dashboard/scan')}`);
        }
      } catch {
        router.push(`/login?next=${encodeURIComponent('/dashboard/scan')}`);
      }
    };
    loadUser();

    // Load company name
    const loadCompanyName = async () => {
      try {
        const response = await apiFetch('/api/company-settings');
        if (response.ok) {
          const data = await response.json();
          if (data.settings?.companyName) {
            setCompanyName(data.settings.companyName);
          }
        }
      } catch (error) {
        console.error('Failed to load company name:', error);
      }
    };
    
    loadCompanyName();

    // Check if mobile device
    const checkMobile = () => {
      const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
      setIsMobile(isMobileDevice);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Check camera permissions
  useEffect(() => {
    const checkCameraPermission = async () => {
      try {
        // Check if permissions API is available
        if ('permissions' in navigator) {
          const result = await navigator.permissions.query({ name: 'camera' as PermissionName });
          setCameraPermission(result.state);
          
          result.addEventListener('change', () => {
            setCameraPermission(result.state);
          });
        } else {
          // Fallback for browsers that don't support permissions API
          setCameraPermission('unknown');
        }
      } catch {
        // صامت: فحص الإذن استعلامي فقط ولا يجب أن يُظهر خطأ في الكونسول
        setCameraPermission('unknown');
      }
    };

    checkCameraPermission();
  }, []);

  const requestCameraPermission = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { 
          facingMode: isMobile ? 'environment' : 'user',
          width: { ideal: isMobile ? 1280 : 640 },
          height: { ideal: isMobile ? 720 : 480 }
        } 
      });
      stream.getTracks().forEach(track => track.stop());
      setCameraPermission('granted');
      return true;
    } catch {
      // صامت: رفض الإذن حالة متوقعة يعالجها الزر برسالة للمستخدم — بلا خطأ كونسول
      setCameraPermission('denied');
      return false;
    }
  };

  useEffect(() => {
    const stopScanner = async () => {
      const instance = html5QrcodeRef.current;
      if (!instance) return;
      html5QrcodeRef.current = null;
      try { await instance.stop(); } catch { /* الكاميرا متوقفة أصلاً */ }
      try { instance.clear(); } catch { /* لا شيء للتنظيف */ }
    };

    const startScanner = async () => {
      if (isScanning && !result) {
        // Request camera permission first
        const hasPermission = cameraPermission === 'granted' || await requestCameraPermission();
        
        if (!hasPermission) {
          alert('يرجى السماح بالوصول إلى الكاميرا لمسح الباركود');
          setIsScanning(false);
          return;
        }

        await new Promise(r => setTimeout(r, 200)); 
        
        const element = document.getElementById("reader");
        if (element) {
          const { Html5Qrcode } = await import("html5-qrcode");
            
          // كاميرا فقط عبر المحرك الأساسي — لا مسار ملف إطلاقاً في هذه الواجهة،
          // ولا واجهة جاهزة من المكتبة بنصوص إنجليزية ثابتة لا تُترجم.
          const html5Qrcode = new Html5Qrcode("reader");
          html5QrcodeRef.current = html5Qrcode;
          const cameraConfig = isMobile
            ? {
                facingMode: 'environment',
                width: { min: 640, ideal: 1280, max: 1920 },
                height: { min: 480, ideal: 720, max: 1080 },
              }
            : { facingMode: 'user' };
          const scanConfig = isMobile
            ? { fps: 15, qrbox: { width: 300, height: 300 }, aspectRatio: 1.0 }
            : { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1.0 };

          try {
            await html5Qrcode.start(
              cameraConfig,
              scanConfig,
              (decodedText: string) => {
                setResult(decodedText);
                void stopScanner();
                // eslint-disable-next-line react-hooks/immutability -- handleVerify معرّفة كدالة مُعلنة (hoisted) وتُستدعى داخل callback بعد بدء الكاميرا
                handleVerify(decodedText);
              },
              () => {
                // تجاهل أخطاء فك الرمز اللحظية أثناء المسح
              }
            );
          } catch {
            await stopScanner();
            setErrorMessage('تعذّر فتح الكاميرا — تأكد من السماح بالوصول إليها وحاول مجدداً');
            setShowError(true);
            setIsScanning(false);
            setTimeout(() => setShowError(false), 5000);
          }
        }
      }
    };

    startScanner();

    return () => {
      void stopScanner();
    };
  }, [isScanning, result, cameraPermission, isMobile]);

  useEffect(() => {
    let cancelled = false;
    const loadMine = async () => {
      try {
        const res = await apiFetch('/api/attendance/corrections', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && Array.isArray(data.corrections)) setMyCorrections(data.corrections);
      } catch {
        // القائمة اختيارية — النموذج يعمل بدونها
      }
      try {
        const res = await apiFetch('/api/attendance/corrections/eligible-days', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled) {
          if (Array.isArray(data.days)) setEligibleDays(data.days);
          if (typeof data.monthlyRemaining === 'number') setMonthlyRemaining(data.monthlyRemaining);
          if (typeof data.monthlyLimit === 'number') setMonthlyLimit(data.monthlyLimit);
        }
      } catch {
        // الأيام المؤهلة اختيارية العرض
      }
    };
    loadMine();
    const interval = setInterval(loadMine, 15000);
    const onFocus = () => loadMine();
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  async function submitCorrection(e: React.FormEvent) {
    e.preventDefault();
    if (corrSubmitting) return;
    setCorrMessage('');
    setCorrError('');
    setCorrSubmitting(true);
    try {
      const res = await apiFetch('/api/attendance/corrections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: corrDate,
          inTime: corrInTime || undefined,
          outTime: corrOutTime || undefined,
          reason: corrReason,
          reasonCategory: corrCategory,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCorrError(data.error || 'تعذّر إرسال طلب التصحيح');
        return;
      }
      setCorrMessage('تم إرسال طلب التصحيح — بانتظار قرار المدير');
      setCorrReason('');
      if (data.correction) setMyCorrections((prev) => [data.correction, ...prev]);
    } catch {
      setCorrError('تعذّر إرسال طلب التصحيح — حاول مجدداً');
    } finally {
      setCorrSubmitting(false);
    }
  }

  function resetLateCard() {
    setLateAttendanceId(null);
    setLateDurationMinutes(null);
    setLateWorkStartTime('');
    setSelectedLateReason(null);
    setLateReasonSaved(false);
    setLateReasonError('');
  }

  async function selectLateReason(reason: LateReason) {
    if (!lateAttendanceId || lateReasonSaved) return;
    setLateReasonError('');
    try {
      const res = await apiFetch('/api/attendance/late-reason', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attendanceId: lateAttendanceId, reason }),
      });
      if (res.ok) {
        setSelectedLateReason(reason);
        setLateReasonSaved(true);
      } else {
        const errData = await res.json().catch(() => ({}));
        setLateReasonError(errData.error || 'تعذّر حفظ السبب');
      }
    } catch {
      setLateReasonError('تعذّر حفظ السبب — حاول مجدداً');
    }
  }

  async function handleVerify(token: string) {
    try {
      const res = await apiFetch("/api/attendance/scan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(pendingEarlyConfirm ? { token, confirmEarlyLeave: true } : { token }),
      });
      
      console.log('API Response status:', res.status);
      
      if (res.ok) {
        const data = await res.json();
        console.log('API Response data:', data);
        
        if (data.success) {
          // وقت الخادم من استجابة الـ API (ساعة الخادم هي المرجع — لا ساعة الموبايل)
          setScanTime(data.attendance.time || new Date().toLocaleTimeString('ar-SA'));

          // تمييز بين IN و OUT في الرسالة والألوان
          const isCheckIn = data.attendance.type === 'IN';
          setScanMessage(isCheckIn ? 'تم تسجيل حضورك' : 'تم تسجيل خروجك');
          setScanColor(isCheckIn ? 'green' : 'blue');

          // دخول متأخر: بطاقة كهرمانية ببيانات الخادم (المدة من بداية الدوام)
          const isLate =
            isCheckIn &&
            data.attendance.status === 'LATE' &&
            typeof data.attendance.id === 'number' &&
            typeof data.attendance.lateDurationMinutes === 'number';
          resetLateCard();
          setPendingEarlyConfirm(false);
          setEarlyConfirmNeeded(false);
          if (isLate) {
            setLateAttendanceId(data.attendance.id);
            setLateDurationMinutes(data.attendance.lateDurationMinutes);
            setLateWorkStartTime(data.attendance.workStartTime || '');
          }

          // إظهار رسالة النجاح الكبيرة وإيقاف الكاميرا فوراً
          setShowSuccess(true);
          setIsScanning(false);

          setTimeout(() => {
            setShowSuccess(false);
            setResult(null);
            setScanMessage('');
            resetLateCard();
          }, isLate ? 30000 : 8000);
        } else {
          setErrorMessage(data.error || 'فشل تسجيل الحضور');
          setShowError(true);
          setResult(null); // إعادة تشغيل الكاميرا تلقائياً للمحاولة التالية
          setTimeout(() => setShowError(false), 8000);
        }
      } else {
        const errData = await res.json();
        if (errData.requiresConfirmation) setEarlyConfirmNeeded(true);
        setErrorMessage(errData.error || 'خطأ في الاتصال بالخادم');
        setShowError(true);
        setResult(null); // إعادة تشغيل الكاميرا تلقائياً للمحاولة التالية
        setTimeout(() => setShowError(false), 8000);
      }
    } catch (error) {
      console.error("API Error:", error);
      setErrorMessage('خطأ في الاتصال بالخادم');
      setShowError(true);
      setResult(null);
      setTimeout(() => setShowError(false), 8000);
    }
  }

  const handleScan = async () => {
    // Request camera permission before starting scan
    if (cameraPermission === 'denied') {
      setErrorMessage('تم رفض إذن الكاميرا. يرجى تفعيله من إعدادات المتصفح');
      setShowError(true);
      setTimeout(() => setShowError(false), 5000);
      return;
    }
    
    setIsScanning(true);
    setResult(null);
    setShowSuccess(false);
    resetLateCard();
  };

  const handleStop = () => {
    setIsScanning(false);
    setResult(null);
    setShowSuccess(false);
    resetLateCard();
    setPendingEarlyConfirm(false);
    setEarlyConfirmNeeded(false);
  };

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    router.push(`/login?next=${encodeURIComponent('/dashboard/scan')}`);
  };

  return (
    <div className={`min-h-screen bg-[#f8fafc] text-slate-900 ${isMobile ? 'pb-20' : 'p-6'}`} style={{ fontFamily: "Cairo, Tajawal, sans-serif" }} translate="no">
      {/* Header */}
      <header className="bg-white border border-slate-200 rounded-lg shadow-sm" translate="no">
        <div className="px-4 py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
                <User className="w-5 h-5 text-blue-600" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#1e293b]">{companyName}</h1>
                <p className="text-xs text-slate-500">نظام الحضور الذكي</p>
              </div>
            </div>
            
            <div className="flex items-center gap-2">
              <Link
                href="/dashboard/leaves"
                className="flex items-center gap-2 px-3 py-2 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl transition-all duration-200"
              >
                <Calendar className="w-4 h-4 text-blue-600" />
                <span className="text-blue-600 text-sm">الإجازات</span>
              </Link>
              <button
                onClick={handleLogout}
                className="flex items-center gap-2 px-3 py-2 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-all duration-200"
              >
                <ArrowRight className="w-4 h-4 text-red-600" />
                <span className="text-red-600 text-sm">خروج</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Error Message */}
      {showError && (
        <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50 w-[90%] max-w-sm
                        bg-white border border-red-200 rounded-2xl shadow-xl p-5 text-center"
             dir="rtl">
          <div className="text-4xl mb-2">
            {errorMessage.includes('أكملت يومك') ? '🎉' : '⚠️'}
          </div>
          <p className="text-slate-800 font-bold text-lg leading-relaxed">
            {errorMessage}
          </p>
          <button
            onClick={() => { setShowError(false); setEarlyConfirmNeeded(false); }}
            className="mt-4 px-6 py-2 bg-slate-100 hover:bg-slate-200
                       text-slate-700 rounded-xl text-sm font-medium transition-colors"
          >
            حسناً
          </button>
          {earlyConfirmNeeded && (
            <button
              onClick={() => {
                setPendingEarlyConfirm(true);
                setEarlyConfirmNeeded(false);
                setShowError(false);
                setResult(null);
                setIsScanning(true);
              }}
              className="mt-4 mr-2 px-6 py-2 bg-amber-500 hover:bg-amber-600
                         text-white rounded-xl text-sm font-medium transition-colors"
            >
              نعم، تسجيل انصراف مبكر
            </button>
          )}
        </div>
      )}

      {/* Error Backdrop */}
      {showError && (
        <div
          className="fixed inset-0 bg-black/20 z-40"
          onClick={() => setShowError(false)}
        />
      )}

      {/* Success Message */}
      {showSuccess && (
        <div className={`m-4 bg-white border ${scanColor === 'green' ? 'border-green-200' : 'border-blue-200'} rounded-3xl p-6 text-center shadow-sm`}>
          <div className="flex items-center justify-center gap-4 mb-4">
            <CheckCircle className={`w-16 h-16 shrink-0 ${scanColor === 'green' ? 'text-green-600' : 'text-blue-600'}`} />
            <div className="text-right">
              <h2 className={`text-4xl font-black ${scanColor === 'green' ? 'text-green-700' : 'text-blue-700'} mb-2`}>{scanMessage}</h2>
              <p className={`text-2xl font-bold ${scanColor === 'green' ? 'text-green-700' : 'text-blue-700'}`}>مرحباً بك يا {employeeName}</p>
              <p className={`text-xl ${scanColor === 'green' ? 'text-green-600' : 'text-blue-600'} mt-2`}>الوقت: {scanTime}</p>
            </div>
          </div>
          <div className={`${scanColor === 'green' ? 'bg-green-50 border-green-200' : 'bg-blue-50 border-blue-200'} rounded-xl p-4 border`}>
            <p className={`${scanColor === 'green' ? 'text-green-700' : 'text-blue-700'} text-sm`}>
              {scanColor === 'green' ? 'تم تسجيل حضورك بنجاح في النظام' : 'تم تسجيل خروجك بنجاح في النظام'}
            </p>
          </div>
          {lateAttendanceId !== null && lateDurationMinutes !== null && (
            <div className="mt-4 bg-amber-50 border border-amber-300 rounded-xl p-4">
              <div className="flex items-center justify-center gap-2 text-amber-800 font-bold">
                <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
                <p>
                  تم تسجيل حضورك الساعة {scanTime.slice(0, 5)}، بعد بداية الدوام بـ{' '}
                  {formatDurationMinutes(lateDurationMinutes)}
                </p>
              </div>
              <p className="text-xs text-amber-700 mt-1">
                المدة محسوبة من بداية الدوام {lateWorkStartTime} لا من نهاية السماح.
              </p>
              <div className="flex flex-wrap justify-center gap-2 mt-3">
                {LATE_REASON_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => selectLateReason(option.value)}
                    disabled={lateReasonSaved}
                    className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors disabled:opacity-60 ${
                      selectedLateReason === option.value
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-amber-900 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-amber-700 mt-2">اختياري، ويراه المدير</p>
              {lateReasonSaved && (
                <p className="text-sm text-green-700 font-semibold mt-1">تم حفظ السبب</p>
              )}
              {lateReasonError && (
                <p className="text-sm text-red-600 mt-1">{lateReasonError}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main Content - Full Screen on Mobile */}
      <div className={`${isMobile ? 'px-4 py-6' : 'max-w-4xl mx-auto p-8'}`}>
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm">
          <div className="text-center mb-6">
            <h2 className={`font-bold text-slate-900 mb-4 ${isMobile ? 'text-2xl' : 'text-3xl'}`}>مسح الباركود</h2>
            <p className="text-slate-600 text-sm">استخدم الكاميرا لتسجيل الحضور</p>
          </div>

          {/* Camera Permission Status */}
          {cameraPermission === 'denied' && (
            <div className="mb-6 bg-red-50 border border-red-200 rounded-xl p-4">
              <div className="flex items-center gap-3">
                <AlertCircle className="w-5 h-5 text-red-600" />
                <div>
                  <p className="text-red-700 font-medium">إذن الكاميرا مرفوض</p>
                  <p className="text-red-600 text-sm">يرجى تفعيل إذن الكاميرا من إعدادات المتصفح</p>
                </div>
              </div>
            </div>
          )}

          {/* Scanner Section - Mobile Optimized */}
          {isScanning ? (
            <div className="mt-6">
              <div className={`relative mx-auto overflow-hidden rounded-2xl border-2 border-blue-500/50 shadow-[0_0_15px_rgba(59,130,246,0.3)] ${
                isMobile ? 'w-full aspect-square' : 'w-full aspect-square max-w-[400px]'
              }`}>
                <div id="reader" className="w-full h-full"></div>
              </div>
              <button 
                onClick={handleStop}
                className="mt-6 w-full bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold py-4 px-6 rounded-2xl transition-all duration-200 shadow-xl hover:shadow-2xl flex items-center justify-center gap-3"
              >
                <X className="w-6 h-6" />
                <span>إلغاء المسح</span>
              </button>
            </div>
          ) : (
            <button
              onClick={handleScan}
              className="w-full bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white font-bold py-4 px-6 rounded-2xl transition-all duration-200 shadow-xl hover:shadow-2xl flex items-center justify-center gap-3"
            >
              {isMobile ? <Smartphone className="w-6 h-6" /> : <Camera className="w-6 h-6" />}
              <span>فتح الكاميرا للمسح</span>
            </button>
          )}
        </div>

        {/* Mobile-optimized Instructions */}
        <div className="mt-6 bg-white rounded-3xl p-6 border border-slate-200 shadow-sm">
          <h3 className="text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-amber-600" />
            تعليمات المسح
          </h3>
          <ul className="space-y-3 text-slate-700 text-sm">
            <li className="flex items-start gap-3">
              <span className="text-blue-400">1.</span>
              <span>تأكد من وجود إضاءة جيدة</span>
            </li>
            <li className="flex items-start gap-3">
              <span className="text-blue-400">2.</span>
              <span>وجه الكاميرا مباشرة نحو الباركود</span>
            </li>
            <li className="flex items-start gap-3">
              <span className="text-blue-400">3.</span>
              <span>حافظ على مسافة مناسبة</span>
            </li>
            {isMobile && (
              <li className="flex items-start gap-3">
                <span className="text-blue-400">4.</span>
                <span>استخدم الكاميرا الخلفية للأداء الأفضل</span>
              </li>
            )}
          </ul>
        </div>

        {/* طلب تصحيح الحضور — خلف رابط لئلا يزاحم المسح */}
        <button
          type="button"
          onClick={() => setShowCorrPanel((v) => !v)}
          className="mt-6 text-sm font-semibold text-blue-700 underline underline-offset-4"
        >
          مشكلة في تسجيلك؟
        </button>
        {showCorrPanel && (
        <div className="mt-3 bg-white rounded-3xl p-6 border border-slate-200 shadow-sm">
          <h3 className="text-lg font-bold text-slate-900 mb-1">طلب تصحيح الحضور</h3>
          <p className="text-xs text-slate-500 mb-2">
            خلال 3 أيام من تاريخه — يراجعه المدير ويصلك إشعار بقراره.
          </p>
          {monthlyRemaining !== null && (
            <p className="text-xs font-semibold text-slate-600 mb-3">
              بقي لك {monthlyRemaining} من {monthlyLimit} هذا الشهر
            </p>
          )}
          {eligibleDays.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {eligibleDays.map((d) => (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => setCorrDate(d.date)}
                  className={`px-3 py-1.5 rounded-lg border text-sm font-medium ${
                    corrDate === d.date
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {formatArabicDateShort(new Date(`${d.date}T00:00:00`))} —{' '}
                  {d.problem === 'MISSING_IN' ? 'بلا دخول' : d.problem === 'MISSING_OUT' ? 'بلا خروج' : 'متأخر'}
                </button>
              ))}
            </div>
          )}
          <form onSubmit={submitCorrection} className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <input
                type="date"
                required
                value={corrDate}
                max={localDateKey(new Date())}
                onChange={(e) => setCorrDate(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
                aria-label="التاريخ"
              />
              <input
                type="time"
                value={corrInTime}
                onChange={(e) => setCorrInTime(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
                aria-label="وقت الدخول المطلوب"
                title="وقت الدخول المطلوب (اختياري)"
              />
              <input
                type="time"
                value={corrOutTime}
                onChange={(e) => setCorrOutTime(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
                aria-label="وقت الخروج المطلوب"
                title="وقت الخروج المطلوب (اختياري)"
              />
            </div>
            <p className="text-[11px] text-slate-500">
              املأ وقت الدخول و/أو وقت الخروج — طلب واحد لليوم كله.
            </p>
            <select
              value={corrCategory}
              onChange={(e) => setCorrCategory(e.target.value as CorrectionReasonCategory)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
              aria-label="سبب التصحيح"
            >
              {CORRECTION_REASON_CATEGORIES.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              placeholder="اشرح السبب (10 أحرف على الأقل…)"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
            />
            <p className="text-[11px] text-slate-500">{corrReason.trim().length} أحرف (10 على الأقل)</p>
            {corrMessage && <p className="text-sm text-green-700 font-semibold">{corrMessage}</p>}
            {corrError && <p className="text-sm text-red-600">{corrError}</p>}
            <button
              type="submit"
              disabled={corrSubmitting || corrReason.trim().length < 10 || (!corrInTime && !corrOutTime)}
              className="w-full py-3 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white font-bold rounded-xl transition-colors"
            >
              {corrSubmitting ? 'جارٍ الإرسال…' : 'إرسال طلب التصحيح'}
            </button>
          </form>
          {myCorrections.length > 0 && (
            <ul className="mt-4 space-y-2 text-sm text-slate-700">
              {myCorrections.map((c) => (
                <li key={c.id} className="bg-slate-50 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                  <span>
                    {formatArabicDateShort(new Date(c.requestedTime))}
                    {c.inTime ? ` دخول ${fmtHM(new Date(c.inTime))}` : ''}
                    {c.outTime ? ` خروج ${fmtHM(new Date(c.outTime))}` : ''}
                    {!c.inTime && !c.outTime ? ` ${c.type === 'OUT' ? 'خروج' : 'دخول'} ${fmtHM(new Date(c.requestedTime))}` : ''}
                    <span className="text-slate-500"> — {c.reason}</span>
                    {c.note ? <span className="text-slate-500"> — {c.note}</span> : null}
                  </span>
                  <span className="font-semibold shrink-0">
                    {c.status === 'PENDING' ? 'معلّق' : c.status === 'APPROVED' ? 'معتمد' : 'مرفوض'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
