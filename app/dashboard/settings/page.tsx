"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { AnimatePresence } from "framer-motion";
import { Building, Clock, AlertTriangle, Save, ArrowLeft, Monitor, Copy } from "lucide-react";
import { formatDateTimeArabic } from "@/lib/format";

interface CompanySettings {
  companyName: string;
  logoUrl: string | null;
  workStartTime: string;
  workEndTime: string;
  gracePeriodMinutes: number;
  checkInOpensMinutesBefore: number;
  checkOutClosesMinutesAfter: number;
  allowEarlyLeave: boolean;
  correctionMonthlyLimit: number;
  correctionDeadlineDays: number;
  screenAllowedIps: string | null;
}

interface ScreenTokenPublic {
  id: number;
  label: string | null;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  lastIp: string | null;
}

const DEFAULT_LOGO_URL = '/logo.png';

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

/** قائمة الشبكات المسموحة للشاشة: IPv4 أو CIDR مفصولة بفواصل — الفارغ مسموح (يعني الكل) */
function isValidAllowedIpsInput(value: string | null): boolean {
  if (value === null) return true;
  const entries = value.split(/[\s,]+/).map((e) => e.trim()).filter(Boolean);
  return entries.every((entry) => {
    const [ipPart, prefixPart] = entry.split('/');
    if (!IPV4_RE.test(ipPart)) return false;
    if (prefixPart !== undefined) {
      if (!/^\d{1,2}$/.test(prefixPart) || Number(prefixPart) > 32) return false;
    }
    return true;
  });
}

/** رابط الشعار: http(s) صالح أو مسار نسبي يبدأ بـ / فقط (لا مسارات Windows/ملفات). الفارغ = الافتراضي */
function isValidLogoUrlInput(value: string | null): boolean {
  if (value === null) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/[\\\s]/.test(trimmed)) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export default function SettingsPage() {
  const router = useRouter();
  const [settings, setSettings] = useState<CompanySettings>({
    companyName: '',
    logoUrl: DEFAULT_LOGO_URL,
    workStartTime: '09:00',
    workEndTime: '17:00',
    gracePeriodMinutes: 15,
    checkInOpensMinutesBefore: 60,
    checkOutClosesMinutesAfter: 240,
    allowEarlyLeave: true,
    correctionMonthlyLimit: 3,
    correctionDeadlineDays: 3,
    screenAllowedIps: null
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [screenUrl, setScreenUrl] = useState('');
  const [generatingScreen, setGeneratingScreen] = useState(false);
  const [screenMessage, setScreenMessage] = useState('');
  const [screenTokens, setScreenTokens] = useState<ScreenTokenPublic[]>([]);
  const [screenLabel, setScreenLabel] = useState('');
  const [revokingScreenId, setRevokingScreenId] = useState<number | null>(null);

  const fetchScreenTokens = async () => {
    try {
      const res = await fetch('/api/attendance/screen-token');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.tokens)) setScreenTokens(data.tokens);
      }
    } catch {
      // القائمة اختيارية عند التحميل — لا نعطل بقية الإعدادات
    }
  };

  useEffect(() => {
    const loadUser = async () => {
      try {
        const res = await fetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          setUserRole(data.user.role);

          // Redirect non-admin users
          if (data.user.role !== 'ADMIN') {
            router.push('/dashboard');
            return;
          }
          fetchScreenTokens();
        } else {
          router.push('/login');
          return;
        }
      } catch {
        router.push('/login');
        return;
      }
    };
    loadUser();

    // eslint-disable-next-line react-hooks/immutability -- fetchSettings دالة مُعلنة (hoisted) وتُستدعى داخل effect بعد اكتمال الرندر
    fetchSettings();
  }, [router]);

  async function fetchSettings() {
    try {
      const response = await fetch('/api/company-settings');
      if (response.ok) {
        const data = await response.json();
        if (data.settings) {
          setSettings({
            companyName: data.settings.companyName || '',
            logoUrl: data.settings.logoUrl || DEFAULT_LOGO_URL,
            workStartTime: data.settings.workStartTime || '09:00',
            workEndTime: data.settings.workEndTime || '17:00',
            gracePeriodMinutes: data.settings.gracePeriodMinutes || 15,
            checkInOpensMinutesBefore: typeof data.settings.checkInOpensMinutesBefore === 'number' ? data.settings.checkInOpensMinutesBefore : 60,
            checkOutClosesMinutesAfter: typeof data.settings.checkOutClosesMinutesAfter === 'number' ? data.settings.checkOutClosesMinutesAfter : 240,
            allowEarlyLeave: typeof data.settings.allowEarlyLeave === 'boolean' ? data.settings.allowEarlyLeave : true,
            correctionMonthlyLimit: typeof data.settings.correctionMonthlyLimit === 'number' ? data.settings.correctionMonthlyLimit : 3,
            correctionDeadlineDays: typeof data.settings.correctionDeadlineDays === 'number' ? data.settings.correctionDeadlineDays : 3,
            screenAllowedIps: data.settings.screenAllowedIps || null
          });
        }
      }
    } catch (error) {
      console.error('Error fetching settings:', error);
    } finally {
      setLoading(false);
    }
  }

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    
    try {
      console.log('Saving settings with payload:', settings);
      
      // Validate required fields
      if (!settings.companyName.trim()) {
        setMessage({ type: 'error', text: 'اسم الشركة مطلوب' });
        return;
      }

      if (!isValidLogoUrlInput(settings.logoUrl)) {
        setMessage({
          type: 'error',
          text: 'رابط الشعار غير صالح: يجب أن يكون رابط http(s) أو مساراً نسبياً يبدأ بـ /',
        });
        return;
      }

      if (!isValidAllowedIpsInput(settings.screenAllowedIps)) {
        setMessage({
          type: 'error',
          text: 'قائمة الشبكات المسموحة غير صالحة: يجب عناوين IPv4 أو شبكات CIDR مفصولة بفواصل',
        });
        return;
      }

      const payload = {
        companyName: settings.companyName.trim(),
        logoUrl: settings.logoUrl?.trim() ? settings.logoUrl.trim() : DEFAULT_LOGO_URL,
        workStartTime: settings.workStartTime,
        workEndTime: settings.workEndTime,
        gracePeriodMinutes: parseInt(settings.gracePeriodMinutes.toString()),
        checkInOpensMinutesBefore: parseInt(settings.checkInOpensMinutesBefore.toString()),
        checkOutClosesMinutesAfter: parseInt(settings.checkOutClosesMinutesAfter.toString()),
        allowEarlyLeave: settings.allowEarlyLeave,
        correctionMonthlyLimit: parseInt(settings.correctionMonthlyLimit.toString()),
        correctionDeadlineDays: parseInt(settings.correctionDeadlineDays.toString()),
        screenAllowedIps: settings.screenAllowedIps?.trim() ? settings.screenAllowedIps.trim() : ''
      };

      console.log('Final payload being sent:', payload);
      
      let response: Response;
      try {
        // Check if we're running on mobile (different host)
        const isMobile = window.location.hostname !== 'localhost';
        const baseUrl = isMobile ? `http://${window.location.hostname}:3000` : '';
        const apiUrl = `${baseUrl}/api/company-settings`;
        
        console.log('Attempting to fetch from:', apiUrl);
        
        response = await fetch(apiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });
        
        console.log('Response status:', response.status);
        console.log('Response headers:', response.headers);
        
      } catch (fetchError) {
        console.error('Failed to reach settings API:', fetchError);
        setMessage({ type: 'error', text: 'تعذر الاتصال بخدمة الإعدادات - تحقق من اتصال الشبكة' });
        return;
      }

      console.log('Response status:', response.status);
      
      if (response.ok) {
        let data: unknown = {};
        try {
          data = await response.json();
        } catch {
          data = {};
        }
        console.log('Save response:', data);
        setMessage({ type: 'success', text: 'تم حفظ الإعدادات بنجاح!' });
      } else {
        let errorData: Record<string, unknown> = {};
        try {
          const parsed = await response.json();
          if (parsed && typeof parsed === "object") {
            errorData = parsed as Record<string, unknown>;
          }
        } catch {
          errorData = {};
        }
        console.error('Save error response:', errorData);
        
        // Handle different error formats
        let errorMessage = 'فشل حفظ الإعدادات';
        if (typeof errorData.error === "string") {
          errorMessage = errorData.error;
        } else if (typeof errorData.details === "string") {
          errorMessage = errorData.details;
        } else if (typeof errorData.message === "string") {
          errorMessage = errorData.message;
        }
        
        setMessage({ type: 'error', text: errorMessage });
      }
    } catch (error) {
      console.error('Network error:', error);
      setMessage({ type: 'error', text: 'خطأ في الاتصال بالخادم' });
    } finally {
      setSaving(false);
    }
  };

  // توليد رابط شاشة عرض جديد (توكن عرض فقط صالح 90 يوماً، يُستعمل مرة واحدة ثم كوكي)
  const generateScreenLink = async () => {
    setGeneratingScreen(true);
    setScreenMessage('');
    try {
      const res = await fetch('/api/attendance/screen-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: screenLabel.trim() || null }),
      });
      const data = await res.json();
      if (!res.ok) {
        setScreenMessage(data.error || 'فشل توليد الرابط');
        return;
      }
      setScreenUrl(data.url);
      await fetchScreenTokens();
    } catch {
      setScreenMessage('خطأ في الاتصال بالخادم');
    } finally {
      setGeneratingScreen(false);
    }
  };

  const revokeScreenToken = async (id: number) => {
    setRevokingScreenId(id);
    setScreenMessage('');
    try {
      const res = await fetch(`/api/attendance/screen-token/${id}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setScreenMessage(data.error || 'فشل إلغاء التوكن');
        return;
      }
      setScreenMessage('تم إلغاء التوكن — أي استعمال لاحق له سيرفض');
      await fetchScreenTokens();
    } catch {
      setScreenMessage('خطأ في الاتصال بالخادم');
    } finally {
      setRevokingScreenId(null);
    }
  };

  const screenTokenStatus = (token: ScreenTokenPublic): string => {
    if (token.revokedAt) return 'ملغى';
    if (token.expiresAt && new Date(token.expiresAt) <= new Date()) return 'منتهٍ';
    return 'نشط';
  };

  const copyScreenLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${screenUrl}`);
      setScreenMessage('تم نسخ الرابط — افتحه على شاشة العرض');
    } catch {
      setScreenMessage('تعذر النسخ — انسخ الرابط يدوياً');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f8fafc] flex items-center justify-center">
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
          className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full"
        />
      </div>
    );
  }

  if (userRole !== 'ADMIN') {
    return null; // Will redirect in useEffect
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] p-8">
      {/* Header */}
      <div className="mb-8">
        <button
          onClick={() => router.push('/dashboard')}
          className="flex items-center gap-2 text-[#475569] hover:text-[#1e293b] transition-colors mb-4"
        >
          <ArrowLeft className="w-5 h-5" />
          العودة إلى لوحة التحكم
        </button>
        <h1 className="text-3xl font-bold text-[#1e293b] mb-2">الإعدادات</h1>
        <p className="text-[#475569]">إدارة إعدادات الشركة والنظام</p>
      </div>

      {/* Message */}
      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`mb-6 p-4 rounded-lg border ${
              message.type === 'success' 
                ? 'bg-green-50 border-green-200 text-green-800' 
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {message.text}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Settings Form */}
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm">
        <div className="p-8">
          <div className="space-y-8">
            {/* Company Information */}
            <div>
              <div className="flex items-center gap-3 mb-6">
                <Building className="w-6 h-6 text-blue-600" />
                <h2 className="text-xl font-bold text-[#1e293b]">معلومات الشركة</h2>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    اسم الشركة *
                  </label>
                  <input
                    type="text"
                    value={settings.companyName}
                    onChange={(e) => setSettings({ ...settings, companyName: e.target.value })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    placeholder="أدخل اسم الشركة"
                  />
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    رابط الشعار (اختياري)
                  </label>
                  <input
                    type="url"
                    value={settings.logoUrl || ''}
                    onChange={(e) => setSettings({ ...settings, logoUrl: e.target.value || null })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    placeholder="/logo.png أو https://example.com/logo.png"
                  />
                </div>
              </div>
            </div>

            {/* Working Hours */}
            <div>
              <div className="flex items-center gap-3 mb-6">
                <Clock className="w-6 h-6 text-blue-600" />
                <h2 className="text-xl font-bold text-[#1e293b]">ساعات العمل</h2>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    وقت بداية العمل
                  </label>
                  <input
                    type="time"
                    value={settings.workStartTime}
                    onChange={(e) => setSettings({ ...settings, workStartTime: e.target.value })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    وقت نهاية العمل
                  </label>
                  <input
                    type="time"
                    value={settings.workEndTime}
                    onChange={(e) => setSettings({ ...settings, workEndTime: e.target.value })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    فترة السماح (دقائق)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="60"
                    value={settings.gracePeriodMinutes}
                    onChange={(e) => setSettings({ ...settings, gracePeriodMinutes: parseInt(e.target.value) || 0 })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-6">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    فتح تسجيل الدخول قبل بداية الدوام (دقائق)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="1440"
                    value={settings.checkInOpensMinutesBefore}
                    onChange={(e) => setSettings({ ...settings, checkInOpensMinutesBefore: parseInt(e.target.value) || 0 })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    إغلاق تسجيل الانصراف بعد نهاية الدوام (دقائق)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="1440"
                    value={settings.checkOutClosesMinutesAfter}
                    onChange={(e) => setSettings({ ...settings, checkOutClosesMinutesAfter: parseInt(e.target.value) || 0 })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    الانصراف المبكر
                  </label>
                  <select
                    value={settings.allowEarlyLeave ? 'allowed' : 'denied'}
                    onChange={(e) => setSettings({ ...settings, allowEarlyLeave: e.target.value === 'allowed' })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  >
                    <option value="allowed">مسموح مع تأكيد الموظف</option>
                    <option value="denied">غير مسموح</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    حد طلبات التصحيح شهرياً
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={settings.correctionMonthlyLimit}
                    onChange={(e) => setSettings({ ...settings, correctionMonthlyLimit: parseInt(e.target.value) || 0 })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    مهلة طلب التصحيح (أيام)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={settings.correctionDeadlineDays}
                    onChange={(e) => setSettings({ ...settings, correctionDeadlineDays: parseInt(e.target.value) || 0 })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  />
                </div>
              </div>
            </div>

            {/* Public display screen link */}
            <div>
              <div className="flex items-center gap-3 mb-6">
                <Monitor className="w-6 h-6 text-blue-600" />
                <h2 className="text-xl font-bold text-[#1e293b]">شاشة العرض العامة</h2>
              </div>

              <p className="text-sm text-slate-600 mb-4">
                يولّد رابطاً بتوكن <strong>عرض فقط</strong> صالح 90 يوماً — افتحه على شاشة العرض مرة واحدة
                بدل جلسة أدمن تنتهي كل 24 ساعة. الرابط يُستعمل مرة واحدة ثم يُستبدل بكوكي على جهاز الشاشة،
                ويمكن إلغاء أي توكن في أي وقت من القائمة أدناه.
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  value={screenLabel}
                  onChange={(e) => setScreenLabel(e.target.value)}
                  placeholder="اسم اختياري للتوكن (مثال: شاشة الاستقبال)"
                  className="px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
                <button
                  onClick={generateScreenLink}
                  disabled={generatingScreen}
                  className="flex items-center gap-2 px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                >
                  <Monitor className="w-4 h-4" />
                  {generatingScreen ? 'جاري التوليد...' : 'توليد رابط جديد'}
                </button>

                {screenUrl && (
                  <>
                    <input
                      type="text"
                      readOnly
                      value={`${typeof window !== 'undefined' ? window.location.origin : ''}${screenUrl}`}
                      className="flex-1 min-w-[280px] px-4 py-2 border border-slate-200 rounded-lg bg-slate-50 text-sm text-slate-600"
                      onFocus={(e) => e.target.select()}
                    />
                    <button
                      onClick={copyScreenLink}
                      className="flex items-center gap-2 px-4 py-2 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 transition-colors"
                    >
                      <Copy className="w-4 h-4" />
                      نسخ
                    </button>
                  </>
                )}
              </div>

              {screenMessage && (
                <p className="text-sm text-slate-500 mt-3">{screenMessage}</p>
              )}

              {/* قائمة توكنات الشاشة */}
              <div className="mt-6">
                <h3 className="text-sm font-semibold text-slate-700 mb-2">توكنات الشاشة</h3>
                {screenTokens.length === 0 ? (
                  <p className="text-sm text-slate-500">لا توجد توكنات بعد.</p>
                ) : (
                  <ul className="space-y-2">
                    {screenTokens.map((token) => (
                      <li
                        key={token.id}
                        className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 rounded-lg px-4 py-3"
                      >
                        <div className="text-sm">
                          <span className="font-medium text-slate-800">
                            {token.label || `توكن #${token.id}`}
                          </span>
                          <span className="text-slate-500">
                            {' '}
                            — {formatDateTimeArabic(token.createdAt)} — {screenTokenStatus(token)}
                            {token.lastIp ? ` — آخر IP: ${token.lastIp}` : ''}
                          </span>
                        </div>
                        {!token.revokedAt && (
                          <button
                            onClick={() => revokeScreenToken(token.id)}
                            disabled={revokingScreenId === token.id}
                            className="px-4 py-1.5 border border-red-200 text-red-600 rounded-lg hover:bg-red-50 transition-colors disabled:opacity-50 text-sm"
                          >
                            {revokingScreenId === token.id ? 'جاري الإلغاء...' : 'إلغاء'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* شبكات مسموحة اختيارياً لتوليد QR بتوكن الشاشة */}
              <div className="mt-6">
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  شبكات مسموحة للشاشة (اختياري)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={settings.screenAllowedIps || ''}
                  onChange={(e) =>
                    setSettings({ ...settings, screenAllowedIps: e.target.value || null })
                  }
                  placeholder="192.168.1.20, 10.0.0.0/24"
                  className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-left"
                />
                <p className="text-xs text-slate-500 mt-1">
                  فارغ = كل الشبكات مسموحة. عناوين IPv4 أو شبكات CIDR مفصولة بفواصل — تُحفظ مع زر حفظ الإعدادات.
                  عنوان الشاشة يُؤخذ من رأس البروكسي الموثوق فقط عند ضبط TRUSTED_PROXY_HEADER في بيئة الخادم —
                  بدونه تُتجاهل رؤوس X-Forwarded-For المُرسلة من العميل وتُرفض الطلبات عند وجود قائمة (فشل مغلق).
                </p>
              </div>
            </div>

            {/* Warning */}
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5" />
                <div>
                  <h3 className="font-medium text-amber-800 mb-1">ملاحظات هامة</h3>
                  <ul className="text-sm text-amber-700 space-y-1">
                    <li>• سيتم تطبيق هذه الإعدادات على جميع الموظفين</li>
                    <li>• فترة السماح هي الوقت الإضافي المسموح به للتأخر</li>
                    <li>• يمكن تعديل هذه الإعدادات في أي وقت</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="border-t border-slate-200 p-6">
          <div className="flex justify-end gap-4">
            <button
              onClick={() => router.push('/dashboard')}
              className="px-6 py-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
            >
              إلغاء
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-2 px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
