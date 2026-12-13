"use client";

import { useState, useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Calendar, 
  Download, 
  Users, 
  Clock,
  CheckCircle,
  AlertTriangle,
  XCircle,
  LogOut,
  FileText,
  Building2,
  Activity,
  ShieldCheck
} from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { formatArabicDate, formatArabicDateShort, formatNumber } from "@/lib/format";
import { lateReasonLabel } from "@/lib/late-reason";
import { selectAttendanceRecordsForDisplay } from "@/lib/attendance-sorting";

interface AttendanceRecord {
  id: number;
  user: {
    id: number;
    name: string;
    email: string;
    department?: {
      name: string;
    };
  };
  employee?: {
    name?: string;
    email?: string;
    department?: {
      name?: string;
    };
  };
  type: string;
  status: string;
  outWithoutIn?: boolean;
  isCorrection?: boolean;
  isSuperseded?: boolean;
  lateReason?: string | null;
  statusBadge: {
    text: string;
    color: string;
    bgColor: string;
    textColor: string;
    borderColor: string;
  };
  timestamp: string;
  time: string;
  date: string;
  formattedDate: string;
}

interface DayCounts {
  checkIns: number;
  onTime: number;
  late: number;
  lateExempt: number;
  out: number;
  earlyLeave: number;
  outWithoutIn: number;
  missingCheckout: number;
  absent: number;
  onLeave: number;
  activeEmployees: number;
  exceptionalDay: boolean;
  exemptUntilMinutes?: number | null;
  lateRatio: number;
}

interface ArrivalBucket {
  startMinutes: number;
  count: number;
  exemptCount: number;
}

interface AttendanceSummary extends DayCounts {
  date: string;
  total: number;
  lateThresholdMinutes: number;
  workEndMinutes: number;
  arrivalBuckets: ArrivalBucket[];
  previousDate: string | null;
  previous: DayCounts | null;
}

function formatMinutesHHMM(minutes: number): string {
  const total = Math.round(minutes);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function fmtHM(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function fmtMinutesHM(minutes: number): string {
  return formatMinutesHHMM(minutes);
}

function diffLabel(requestedIso: string, originalIso: string): string {
  const diff = Math.round((new Date(requestedIso).getTime() - new Date(originalIso).getTime()) / 60000);
  return `${diff > 0 ? "+" : ""}${diff} دقيقة`;
}

const EMPTY_SUMMARY: AttendanceSummary = {
  date: "",
  checkIns: 0,
  onTime: 0,
  late: 0,
  lateExempt: 0,
  out: 0,
  earlyLeave: 0,
  outWithoutIn: 0,
  missingCheckout: 0,
  absent: 0,
  onLeave: 0,
  activeEmployees: 0,
  exceptionalDay: false,
  exemptUntilMinutes: null,
  lateRatio: 0,
  total: 0,
  lateThresholdMinutes: 555,
  workEndMinutes: 17 * 60,
  arrivalBuckets: [],
  previousDate: null,
  previous: null,
};

export default function ReportsPage() {
  const { addToast } = useToast();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [showSuperseded, setShowSuperseded] = useState(false);
  // طلبات تصحيح الحضور (للمدير)
  const [corrections, setCorrections] = useState<Array<{
    id: number;
    employeeId: number;
    date: string;
    type: string;
    requestedTime: string;
    reason: string;
    status: string;
    note: string | null;
    existingTime?: string | null;
    inTime?: string | null;
    outTime?: string | null;
    originalInTime?: string | null;
    originalOutTime?: string | null;
    medianMinutes?: number | null;
    requestsLast30?: number;
    teamLateRatio?: number | null;
    employee: { id: number; name: string; email: string };
    reviewer: { id: number; name: string } | null;
  }>>([]);
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const [corrMessage, setCorrMessage] = useState('');
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [summary, setSummary] = useState<AttendanceSummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [companyName, setCompanyName] = useState("شركة الاتحاد");

  useEffect(() => {
    loadLatestDateWithAttendance();
    loadCompanyName();
    fetchCorrections();
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.user?.id) setCurrentUserId(data.user.id);
      })
      .catch(() => {});
    const interval = setInterval(() => fetchCorrections(), 15000);
    const onFocus = () => fetchCorrections();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  async function fetchCorrections() {
    try {
      const response = await fetch('/api/attendance/corrections?scope=review', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (Array.isArray(data.corrections)) setCorrections(data.corrections);
    } catch {
      // القسم اختياري — غيابه لا يعطل التقارير
    }
  }

  async function reviewCorrection(id: number, decision: 'APPROVE' | 'REJECT') {
    setCorrMessage('');
    try {
      const response = await fetch(`/api/attendance/corrections/${id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, note: reviewNotes[id] || '' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setCorrMessage(data.error || 'تعذّرت مراجعة الطلب');
        return;
      }
      setCorrMessage(decision === 'APPROVE' ? 'تم اعتماد الطلب وأُنشئ السجل المصحح' : 'تم رفض الطلب');
      await fetchCorrections();
      loadAttendanceData();
    } catch {
      setCorrMessage('تعذّرت مراجعة الطلب — حاول مجدداً');
    }
  }

  async function loadLatestDateWithAttendance() {
    try {
      const response = await fetch('/api/attendance/latest-date');
      if (response.ok) {
        const data = await response.json();
        if (data.date) {
          setSelectedDate(data.date);
        } else {
          setSelectedDate(new Date().toISOString().split('T')[0]);
        }
      } else {
        setSelectedDate(new Date().toISOString().split('T')[0]);
      }
    } catch (error) {
      console.error('Failed to load latest date:', error);
      setSelectedDate(new Date().toISOString().split('T')[0]);
    }
  }

  useEffect(() => {
    if (selectedDate) {
      loadAttendanceData();
    }
  }, [selectedDate]);

  async function loadCompanyName() {
    try {
      const response = await fetch('/api/company-settings');
      if (response.ok) {
        const data = await response.json();
        if (data.settings?.companyName) {
          setCompanyName(data.settings.companyName);
        }
      }
    } catch (error) {
      console.error('Failed to load company name:', error);
    }
  }

  async function loadAttendanceData() {
    try {
      setLoading(true);
      const response = await fetch(`/api/attendance?date=${selectedDate}`);
      if (response.ok) {
        const data = await response.json();
        setRecords(data.records || []);
        // الغياب يأتي محسوباً من الـ API (النشطون − من لديهم دخول − من في إجازة) — بلا أي تصفير محلي
        setSummary(data.summary);
      }
    } catch (error) {
      console.error('Failed to load attendance data:', error);
    } finally {
      setLoading(false);
    }
  }

  const displayedRecords = useMemo(
    () => selectAttendanceRecordsForDisplay(records, showSuperseded),
    [records, showSuperseded]
  );

  const handleExport = () => {
    window.print();
  };

  const handleExportCSV = async () => {
    try {
      setExporting(true);
      const headers = ["اسم الموظف", "البريد الإلكتروني", "القسم", "التاريخ", "الوقت", "نوع الحضور", "الحالة"];
      const csvRows = [
        [companyName],
        [`تقرير الحضور - ${formatArabicDate(selectedDate)}`],
        [],
        headers,
        ...displayedRecords.map((record) => [
          record.user?.name || record.employee?.name || "غير محدد",
          record.user?.email || record.employee?.email || "",
          record.user?.department?.name || record.employee?.department?.name || "غير محدد",
          record.formattedDate,
          record.time,
          record.type === "IN" ? "دخول" : "خروج",
          record.statusBadge.text,
        ]),
      ];
      // Use semicolon separator for better Excel compatibility with Arabic
      const csv = "\ufeff" + csvRows.map((row) => 
        row.map((cell) => {
          const cellText = String(cell ?? "").replace(/"/g, '""');
          // Wrap in quotes if contains semicolon or newline
          if (cellText.includes(';') || cellText.includes('\n') || cellText.includes('"')) {
            return `"${cellText}"`;
          }
          return cellText;
        }).join(";")
      ).join("\r\n");
      
      const blob = new Blob([csv], { type: "application/vnd.ms-excel;charset=utf-8;" });
      
      // Create download link with UTF-8 BOM
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `attendance-report-${selectedDate}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      addToast({
        title: "نجاح",
        description: "تم تصدير التقرير بنجاح",
        type: "success"
      });
    } catch (error) {
      console.error('CSV export error:', error);
      addToast({
        title: "خطأ",
        description: "فشل تصدير التقرير",
        type: "error"
      });
    } finally {
      setExporting(false);
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'ON_TIME':
        return <CheckCircle className="w-4 h-4" />;
      case 'LATE':
        return <AlertTriangle className="w-4 h-4" />;
      case 'ABSENT':
        return <XCircle className="w-4 h-4" />;
      case 'OUT':
      case 'EARLY_OUT':
        return <LogOut className="w-4 h-4" />;
      case 'EARLY_LEAVE':
        return <LogOut className="w-4 h-4" />;
      default:
        return <Clock className="w-4 h-4" />;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'ON_TIME':
        return 'bg-green-100 text-green-800 border-green-200';
      case 'LATE':
        return 'bg-yellow-100 text-yellow-800 border-yellow-200';
      case 'ABSENT':
        return 'bg-red-100 text-red-800 border-red-200';
      case 'OUT':
      case 'EARLY_OUT':
        return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'EARLY_LEAVE':
        return 'bg-orange-100 text-orange-800 border-orange-200';
      default:
        return 'bg-gray-100 text-gray-800 border-gray-200';
    }
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: 0.1
      }
    }
  };

  const itemVariants = {
    hidden: { y: 20, opacity: 0 },
    visible: {
      y: 0,
      opacity: 1,
      transition: {
        type: "spring" as const,
        stiffness: 100,
        damping: 20
      }
    }
  };

  // اليوم الحالي قبل نهاية الدوام: من لم يسجّل بعد لم يصبح "غائباً" بعد
  const todayKeyLocal = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const nowMinutesLocal = new Date().getHours() * 60 + new Date().getMinutes();
  const isTodayBeforeWorkEnd =
    selectedDate === todayKeyLocal && nowMinutesLocal < summary.workEndMinutes;

  const summaryRow1 = [
    { label: 'دخول', value: summary.checkIns, previous: summary.previous?.checkIns, icon: Users, iconBg: 'bg-blue-600', valueClass: 'text-slate-900' },
    { label: 'في الوقت', value: summary.onTime, previous: summary.previous?.onTime, icon: CheckCircle, iconBg: 'bg-green-600', valueClass: 'text-green-600' },
    { label: 'متأخر', value: summary.late, previous: summary.previous?.late, icon: AlertTriangle, iconBg: 'bg-yellow-500', valueClass: 'text-yellow-600' },
    { label: 'معفى', value: summary.lateExempt, previous: summary.previous?.lateExempt, icon: ShieldCheck, iconBg: 'bg-purple-600', valueClass: 'text-purple-600' },
  ];

  const summaryRow2 = [
    { label: 'خروج', value: summary.out, previous: summary.previous?.out, icon: LogOut, iconBg: 'bg-blue-600', valueClass: 'text-blue-600' },
    { label: 'خروج مبكر', value: summary.earlyLeave, previous: summary.previous?.earlyLeave, icon: Clock, iconBg: 'bg-orange-500', valueClass: 'text-orange-600' },
    { label: 'لم يسجّل انصرافه', value: summary.missingCheckout ?? 0, previous: summary.previous?.missingCheckout, icon: AlertTriangle, iconBg: 'bg-amber-500', valueClass: 'text-amber-600' },
    { label: isTodayBeforeWorkEnd ? 'لم يسجّلوا بعد' : 'غياب', value: summary.absent, previous: summary.previous?.absent, icon: XCircle, iconBg: 'bg-red-600', valueClass: 'text-red-600' },
    { label: 'إجازة', value: summary.onLeave, previous: summary.previous?.onLeave, icon: FileText, iconBg: 'bg-slate-600', valueClass: 'text-slate-700' },
  ];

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

  return (
    <div className="min-h-screen bg-[#f8fafc]">
      {/* Header */}
      <motion.div
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        className="bg-white border border-slate-200 rounded-lg shadow-sm"
      >
        <div className="max-w-7xl mx-auto px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <motion.div
                whileHover={{ scale: 1.05 }}
                className="w-12 h-12 bg-blue-600 rounded-xl flex items-center justify-center"
              >
                <FileText className="w-6 h-6 text-white" />
              </motion.div>
              <div>
                <h1 className="text-3xl font-bold text-slate-900">
                  تقارير الحضور
                </h1>
                <p className="text-slate-600">عرض وتصدير سجلات الحضور المتقدمة</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <motion.input
                whileFocus={{ scale: 1.02 }}
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-4 py-2 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={handleExport}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white font-medium rounded-lg flex items-center gap-2 transition-all"
              >
                <FileText className="w-4 h-4" />
                طباعة / تصدير PDF
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={handleExportCSV}
                disabled={exporting}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 disabled:bg-green-800 disabled:opacity-50 text-white font-medium rounded-lg flex items-center gap-2 transition-all"
              >
                {exporting ? (
                  <>
                    <motion.div
                      animate={{ rotate: 360 }}
                      transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
                      className="w-4 h-4 border-2 border-white border-t-transparent rounded-full"
                    />
                    جاري التصدير...
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    تصدير CSV
                  </>
                )}
              </motion.button>
            </div>
          </div>
        </div>
      </motion.div>

      <div className="max-w-7xl mx-auto px-6 py-6">
        {/* Company Header */}
        <motion.div
          variants={itemVariants}
          initial="hidden"
          animate="visible"
          className="bg-white rounded-3xl border border-slate-200 shadow-sm p-8 mb-6"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <motion.div
                whileHover={{ scale: 1.1 }}
                className="w-16 h-16 bg-blue-600 rounded-2xl flex items-center justify-center"
              >
                <Building2 className="w-8 h-8 text-white" />
              </motion.div>
              <div>
                <h2 className="text-2xl font-bold text-slate-900">
                  {companyName}
                </h2>
                <p className="text-slate-600">تقرير الحضور اليومي - {formatArabicDate(selectedDate)}</p>
              </div>
            </div>
            <motion.div
              whileHover={{ scale: 1.05 }}
              className="flex items-center gap-2 px-4 py-2 bg-blue-50 rounded-lg"
            >
              <Activity className="w-4 h-4 text-blue-600" />
              <span className="text-blue-600 font-medium">نشط</span>
            </motion.div>
          </div>
        </motion.div>

        {summary.exceptionalDay && (
          <motion.div
            variants={itemVariants}
            initial="hidden"
            animate="visible"
            className="bg-amber-50 border border-amber-200 rounded-2xl px-6 py-4 mb-6 flex items-center gap-3"
          >
            <ShieldCheck className="w-6 h-6 text-amber-600" />
            <p className="text-amber-800 font-medium">
              {typeof summary.exemptUntilMinutes === "number"
                ? `يوم استثنائي معتمد: تأخر ${Math.round(summary.lateRatio * 100)}% من الفريق — أُعفي التأخير حتى ${formatMinutesHHMM(summary.exemptUntilMinutes)}، وما بعدها بقي متأخراً`
                : `يوم استثنائي معتمد: تأخر ${Math.round(summary.lateRatio * 100)}% من الفريق، لم يُحتسب التأخير`}
            </p>
          </motion.div>
        )}

        {/* Summary Cards: row 1 from IN records per employee, row 2 out/absence */}
        <motion.div variants={containerVariants} initial="hidden" animate="visible" className="mb-6">
          <h3 className="text-sm font-semibold text-slate-500 mb-3">الحضور (من سجلات الدخول)</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-6">
            {summaryRow1.map((card) => {
              const Icon = card.icon;
              return (
                <motion.div
                  key={card.label}
                  variants={itemVariants}
                  whileHover={{ scale: 1.02, y: -5 }}
                  className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-slate-600 mb-1">{card.label}</p>
                      <p className={`text-3xl font-bold ${card.valueClass}`}>{formatNumber(card.value)}</p>
                    </div>
                    <motion.div whileHover={{ rotate: 360 }} transition={{ duration: 0.5 }} className={`w-12 h-12 ${card.iconBg} rounded-xl flex items-center justify-center`}>
                      <Icon className="w-6 h-6 text-white" />
                    </motion.div>
                  </div>
                  <div className="mt-4"><span className="text-sm text-slate-500">{formatNumber(card.value)} من {formatNumber(summary.activeEmployees)} موظفاً</span></div>
                </motion.div>
              );
            })}
          </div>

          <h3 className="text-sm font-semibold text-slate-500 mb-3">الخروج والغياب</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {summaryRow2.map((card) => {
              const Icon = card.icon;
              return (
                <motion.div
                  key={card.label}
                  variants={itemVariants}
                  whileHover={{ scale: 1.02, y: -5 }}
                  className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-slate-600 mb-1">{card.label}</p>
                      <p className={`text-3xl font-bold ${card.valueClass}`}>{formatNumber(card.value)}</p>
                    </div>
                    <motion.div whileHover={{ rotate: 360 }} transition={{ duration: 0.5 }} className={`w-12 h-12 ${card.iconBg} rounded-xl flex items-center justify-center`}>
                      <Icon className="w-6 h-6 text-white" />
                    </motion.div>
                  </div>
                  <div className="mt-4"><span className="text-sm text-slate-500">{formatNumber(card.value)} من {formatNumber(summary.activeEmployees)} موظفاً</span></div>
                </motion.div>
              );
            })}
          </div>
        </motion.div>

        {/* Attendance Records Table */}
        <motion.div
          variants={itemVariants}
          initial="hidden"
          animate="visible"
          className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden"
        >
          <div className="p-6 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
              <Calendar className="w-6 h-6 text-blue-600" />
              سجلات الحضور المتقدمة
            </h3>
            <label htmlFor="show-superseded" className="no-print inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                id="show-superseded"
                type="checkbox"
                checked={showSuperseded}
                onChange={(e) => setShowSuperseded(e.target.checked)}
              />
              إظهار السجلات المستبدلة
            </label>
          </div>

          <div className="print-header hidden print:block">
            <h1 style={{fontSize:'20pt', color:'#1E3A8A'}}>{companyName}</h1>
            <p style={{color:'#475569'}}>تقرير الحضور - {selectedDate}</p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4 text-right text-xs font-semibold text-slate-700 uppercase tracking-wider">الموظف</th>
                  <th className="px-6 py-4 text-right text-xs font-semibold text-slate-700 uppercase tracking-wider">القسم</th>
                  <th className="px-6 py-4 text-right text-xs font-semibold text-slate-700 uppercase tracking-wider">التاريخ</th>
                  <th className="px-6 py-4 text-right text-xs font-semibold text-slate-700 uppercase tracking-wider">الوقت</th>
                  <th className="px-6 py-4 text-right text-xs font-semibold text-slate-700 uppercase tracking-wider">النوع</th>
                  <th className="px-6 py-4 text-right text-xs font-semibold text-slate-700 uppercase tracking-wider">الحالة</th>
                  <th className="px-6 py-4 text-right text-xs font-semibold text-slate-700 uppercase tracking-wider">سبب التأخير</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <AnimatePresence>
                  {displayedRecords.map((record, index) => (
                    <motion.tr
                      key={record.id}
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 20 }}
                      transition={{ delay: index * 0.05 }}
                      whileHover={{ scale: 1.01, backgroundColor: "rgba(59, 130, 246, 0.05)" }}
                      className="hover:bg-blue-50/50 transition-colors"
                    >
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">{record.employee?.name || record.user?.name || 'غير معروف'}</div>
                          <div className="text-sm text-slate-500">{record.employee?.email || record.user?.email || ''}</div>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="text-sm text-slate-900">{record.user?.department?.name || record.employee?.department?.name || 'غير محدد'}</span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="text-sm text-slate-900">{record.formattedDate}</span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="text-sm font-medium text-slate-900">{record.time}</span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <motion.span
                          whileHover={{ scale: 1.05 }}
                          className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-full border ${
                            record.type === 'IN' 
                              ? 'bg-blue-100 text-blue-800 border-blue-200' 
                              : 'bg-slate-100 text-slate-800 border-slate-200'
                          }`}
                        >
                          {record.type === 'IN' ? 'دخول' : 'خروج'}
                        </motion.span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <motion.span
                          whileHover={{ scale: 1.05 }}
                          className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-full border ${record.outWithoutIn ? 'bg-amber-100 text-amber-800 border-amber-200' : getStatusColor(record.status)}`}
                        >
                          {getStatusIcon(record.status)}
                          {record.statusBadge.text}
                        </motion.span>
                        {record.isCorrection && (
                          <span className="block mt-1 text-[11px] font-semibold text-slate-600">
                            تصحيح معتمد
                          </span>
                        )}
                        {record.isSuperseded && (
                          <span className="block mt-1 text-[11px] font-semibold text-slate-500">
                            استُبدل بتصحيح
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="text-sm text-slate-900">
                          {record.lateReason ? lateReasonLabel(record.lateReason) : "—"}
                        </span>
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
            
            {displayedRecords.length === 0 && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-center py-16"
              >
                <motion.div
                  animate={{ scale: [1, 1.1, 1] }}
                  transition={{ duration: 2, repeat: Infinity }}
                  className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mx-auto mb-4"
                >
                  <Calendar className="w-8 h-8 text-slate-400" />
                </motion.div>
                <p className="text-slate-600 text-lg">لا توجد سجلات حضور في هذا التاريخ</p>
              </motion.div>
            )}
          </div>
        </motion.div>

        {/* طلبات تصحيح الحضور — للمدير */}
        <motion.div
          variants={itemVariants}
          initial="hidden"
          animate="visible"
          className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 mt-6"
        >
          <h3 className="text-xl font-semibold text-slate-900 mb-1">طلبات تصحيح الحضور</h3>
          <p className="text-xs text-slate-500 mb-4">
            اعتماد الطلب ينشئ سجلاً موسوماً «تصحيح معتمد» دون تعديل أي سجل موجود، ويُشعَر الطرفان.
          </p>
          {corrMessage && <p className="text-sm text-slate-700 mb-3">{corrMessage}</p>}
          {corrections.length === 0 ? (
            <p className="text-sm text-slate-500">لا توجد طلبات تصحيح.</p>
          ) : (
            <ul className="space-y-3">
              {corrections.map((c) => (
                <li key={c.id} className="border border-slate-200 rounded-xl p-4 text-sm text-slate-700">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">{c.employee.name}</span>
                    <span>
                      {formatArabicDateShort(new Date(c.requestedTime))}
                      {c.inTime ? ` — دخول ${fmtHM(new Date(c.inTime))}` : ''}
                      {c.outTime ? ` — خروج ${fmtHM(new Date(c.outTime))}` : ''}
                      {!c.inTime && !c.outTime
                        ? ` — ${c.type === 'OUT' ? 'خروج' : 'دخول'} ${fmtHM(new Date(c.requestedTime))}`
                        : ''}
                    </span>
                    <span className="font-semibold">
                      {c.status === 'PENDING' ? 'معلّق' : c.status === 'APPROVED' ? 'معتمد' : 'مرفوض'}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-500">سبب الطلب: {c.reason}</p>
                  <p className="mt-1 text-slate-500">
                    الأصلي: دخول {c.originalInTime ? fmtHM(new Date(c.originalInTime)) : '—'} · خروج{' '}
                    {c.originalOutTime ? fmtHM(new Date(c.originalOutTime)) : '—'}
                  </p>
                  {(c.inTime || c.outTime) && (
                    <p className="mt-1 text-slate-500">
                      الفرق:{' '}
                      {c.inTime && c.originalInTime
                        ? `دخول ${diffLabel(c.inTime, c.originalInTime)} `
                        : ''}
                      {c.outTime && c.originalOutTime ? `خروج ${diffLabel(c.outTime, c.originalOutTime)}` : ''}
                    </p>
                  )}
                  <p className="mt-1 text-slate-500">
                    وسيط وصوله المعتاد:{' '}
                    {typeof c.medianMinutes === 'number' ? fmtMinutesHM(c.medianMinutes) : 'لا يكفي التاريخ بعد'} ·
                    طلباته آخر 30 يوماً: {c.requestsLast30 ?? 0} · تأخر الفريق ذلك اليوم:{' '}
                    {typeof c.teamLateRatio === 'number' ? `${Math.round(c.teamLateRatio * 100)}%` : '—'}
                  </p>
                  {c.note && <p className="mt-1 text-slate-500">ملاحظة المراجعة: {c.note}</p>}
                  {c.reviewer && <p className="mt-1 text-slate-500">راجعه: {c.reviewer.name}</p>}
                  {c.status === 'PENDING' && c.employeeId === currentUserId && (
                    <p className="mt-3 text-sm font-semibold text-slate-600">ينتظر مديراً آخر</p>
                  )}
                  {c.status === 'PENDING' && c.employeeId !== currentUserId && (
                    <div className="flex flex-wrap items-center gap-2 mt-3">
                      <input
                        type="text"
                        value={reviewNotes[c.id] || ''}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [c.id]: e.target.value }))}
                        placeholder="ملاحظة (مطلوبة عند الرفض)"
                        className="px-3 py-1.5 border border-slate-200 rounded-lg text-sm flex-1 min-w-[180px]"
                      />
                      <button
                        type="button"
                        onClick={() => reviewCorrection(c.id, 'APPROVE')}
                        className="px-4 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium"
                      >
                        اعتماد
                      </button>
                      <button
                        type="button"
                        onClick={() => reviewCorrection(c.id, 'REJECT')}
                        className="px-4 py-1.5 bg-white border border-red-200 text-red-600 hover:bg-red-50 rounded-lg text-sm font-medium"
                      >
                        رفض
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </motion.div>
      </div>
    </div>
  );
}
