"use client";

import { useState, useEffect } from "react";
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
  ArrowUpRight,
  ArrowDownRight,
  ShieldCheck,
  Minus
} from "lucide-react";
import { useToast } from "@/components/ui/toast";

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
  absent: number;
  onLeave: number;
  activeEmployees: number;
  exceptionalDay: boolean;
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
  arrivalBuckets: ArrivalBucket[];
  previousDate: string | null;
  previous: DayCounts | null;
}

const EMPTY_SUMMARY: AttendanceSummary = {
  date: "",
  checkIns: 0,
  onTime: 0,
  late: 0,
  lateExempt: 0,
  out: 0,
  earlyLeave: 0,
  absent: 0,
  onLeave: 0,
  activeEmployees: 0,
  exceptionalDay: false,
  lateRatio: 0,
  total: 0,
  lateThresholdMinutes: 555,
  arrivalBuckets: [],
  previousDate: null,
  previous: null,
};

export default function ReportsPage() {
  const { addToast } = useToast();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [summary, setSummary] = useState<AttendanceSummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [companyName, setCompanyName] = useState("شركة الاتحاد");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- دوال مُعلنة (hoisted) تُستدعى داخل effect بعد اكتمال الرندر
    loadLatestDateWithAttendance();
    // eslint-disable-next-line react-hooks/immutability
    loadCompanyName();
  }, []);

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
      // eslint-disable-next-line react-hooks/immutability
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

  const handleExport = () => {
    window.print();
  };

  const handleExportCSV = async () => {
    try {
      setExporting(true);
      const headers = ["اسم الموظف", "البريد الإلكتروني", "القسم", "التاريخ", "الوقت", "نوع الحضور", "الحالة"];
      const csvRows = [
        [companyName],
        [`تقرير الحضور - ${new Date(selectedDate).toLocaleDateString("ar-SA")}`],
        [],
        headers,
        ...records.map((record) => [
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

  // نسبة التغيّر مقابل آخر يوم عمل سابق (محسوبة من بيانات الـ API — لا ثوابت)
  const deltaPct = (current: number, previous: number | undefined | null): number | null => {
    if (previous === null || previous === undefined || previous === 0) return null;
    return ((current - previous) / previous) * 100;
  };

  const renderDelta = (current: number, previous: number | undefined | null) => {
    const pct = deltaPct(current, previous);
    if (pct === null) {
      return <span className="text-sm text-slate-400">لا يوم عمل سابق للمقارنة</span>;
    }
    if (pct === 0) {
      return (
        <span className="text-sm text-slate-500 flex items-center gap-1">
          <Minus className="w-4 h-4 text-slate-400" /> 0% من آخر يوم عمل
        </span>
      );
    }
    const Icon = pct > 0 ? ArrowUpRight : ArrowDownRight;
    return (
      <span
        className={`text-sm flex items-center gap-1 ${pct > 0 ? 'text-green-500' : 'text-red-500'}`}
      >
        <Icon className="w-4 h-4" />
        {pct > 0 ? '+' : ''}
        {pct.toFixed(0)}% من آخر يوم عمل
      </span>
    );
  };

  const summaryRow1 = [
    { label: 'دخول', value: summary.checkIns, previous: summary.previous?.checkIns, icon: Users, iconBg: 'bg-blue-600', valueClass: 'text-slate-900' },
    { label: 'في الوقت', value: summary.onTime, previous: summary.previous?.onTime, icon: CheckCircle, iconBg: 'bg-green-600', valueClass: 'text-green-600' },
    { label: 'متأخر', value: summary.late, previous: summary.previous?.late, icon: AlertTriangle, iconBg: 'bg-yellow-500', valueClass: 'text-yellow-600' },
    { label: 'معفى', value: summary.lateExempt, previous: summary.previous?.lateExempt, icon: ShieldCheck, iconBg: 'bg-purple-600', valueClass: 'text-purple-600' },
  ];

  const summaryRow2 = [
    { label: 'خروج', value: summary.out, previous: summary.previous?.out, icon: LogOut, iconBg: 'bg-blue-600', valueClass: 'text-blue-600' },
    { label: 'خروج مبكر', value: summary.earlyLeave, previous: summary.previous?.earlyLeave, icon: Clock, iconBg: 'bg-orange-500', valueClass: 'text-orange-600' },
    { label: 'غياب', value: summary.absent, previous: summary.previous?.absent, icon: XCircle, iconBg: 'bg-red-600', valueClass: 'text-red-600' },
    { label: 'إجازة', value: summary.onLeave, previous: summary.previous?.onLeave, icon: FileText, iconBg: 'bg-slate-600', valueClass: 'text-slate-700' },
  ];

  const formatMinutes = (minutes: number): string => {
    const total = Math.round(minutes);
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };

  // هندسة رسم توزيع الوصول (SVG يدوي — لا recharts في المشروع)
  const chartBuckets = summary.arrivalBuckets;
  const chartMax = Math.max(1, ...chartBuckets.map((b) => b.count));
  const CHART_W = 760;
  const CHART_H = 240;
  const CHART_PAD_L = 36;
  const CHART_PAD_R = 12;
  const CHART_PAD_T = 22;
  const CHART_PAD_B = 32;
  const chartPlotW = CHART_W - CHART_PAD_L - CHART_PAD_R;
  const chartPlotH = CHART_H - CHART_PAD_T - CHART_PAD_B;
  const bucketWidth = chartBuckets.length > 0 ? chartPlotW / chartBuckets.length : chartPlotW;
  const thresholdX =
    chartBuckets.length > 0
      ? CHART_PAD_L +
        ((summary.lateThresholdMinutes - chartBuckets[0].startMinutes) / 10) * bucketWidth
      : 0;
  const xLabelEvery = Math.max(1, Math.ceil(chartBuckets.length / 6));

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
          <div className="flex items-center justify-between">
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
            <div className="flex items-center gap-3">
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
                <p className="text-slate-600">تقرير الحضور اليومي - {new Date(selectedDate).toLocaleDateString('ar-SA')}</p>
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
              يوم استثنائي معتمد: تأخر {Math.round(summary.lateRatio * 100)}% من الفريق، لم يُحتسب التأخير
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
                      <p className={`text-3xl font-bold ${card.valueClass}`}>{card.value}</p>
                    </div>
                    <motion.div whileHover={{ rotate: 360 }} transition={{ duration: 0.5 }} className={`w-12 h-12 ${card.iconBg} rounded-xl flex items-center justify-center`}>
                      <Icon className="w-6 h-6 text-white" />
                    </motion.div>
                  </div>
                  <div className="mt-4">{renderDelta(card.value, card.previous)}</div>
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
                      <p className={`text-3xl font-bold ${card.valueClass}`}>{card.value}</p>
                    </div>
                    <motion.div whileHover={{ rotate: 360 }} transition={{ duration: 0.5 }} className={`w-12 h-12 ${card.iconBg} rounded-xl flex items-center justify-center`}>
                      <Icon className="w-6 h-6 text-white" />
                    </motion.div>
                  </div>
                  <div className="mt-4">{renderDelta(card.value, card.previous)}</div>
                </motion.div>
              );
            })}
          </div>
        </motion.div>

        {/* Arrival distribution: 10-minute buckets, threshold line, exempt shading */}
        <motion.div variants={itemVariants} initial="hidden" animate="visible" className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 mb-6">
          <h3 className="text-xl font-semibold text-slate-900 mb-1">توزيع أوقات الوصول</h3>
          <p className="text-sm text-slate-500 mb-4">
            كل عمود = 10 دقائق · الخط عند بداية الدوام + فترة السماح ({formatMinutes(summary.lateThresholdMinutes)}) ·
            الجزء المظلل = متأخرون معفون (يوم استثنائي معتمد)
          </p>
          {chartBuckets.length === 0 ? (
            <p className="text-slate-500 text-sm py-8 text-center">لا وصول مسجلاً في هذا اليوم</p>
          ) : (
            <>
              <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="w-full" role="img" aria-label="توزيع أوقات الوصول">
                <defs>
                  <pattern id="exemptHatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="6" height="6" fill="#f59e0b" />
                    <rect width="3" height="6" fill="#fde68a" />
                  </pattern>
                </defs>
                <line x1={CHART_PAD_L} y1={CHART_PAD_T} x2={CHART_PAD_L} y2={CHART_PAD_T + chartPlotH} stroke="#cbd5e1" strokeWidth="1" />
                <line x1={CHART_PAD_L} y1={CHART_PAD_T + chartPlotH} x2={CHART_W - CHART_PAD_R} y2={CHART_PAD_T + chartPlotH} stroke="#94a3b8" strokeWidth="1" />
                <text x={CHART_PAD_L - 6} y={CHART_PAD_T + 4} textAnchor="end" fontSize="11" fill="#64748b">{chartMax}</text>
                <text x={CHART_PAD_L - 6} y={CHART_PAD_T + chartPlotH} textAnchor="end" fontSize="11" fill="#64748b">0</text>
                {chartBuckets.map((bucket, i) => {
                  const x = CHART_PAD_L + i * bucketWidth;
                  const normalCount = bucket.count - bucket.exemptCount;
                  const normalH = (normalCount / chartMax) * chartPlotH;
                  const exemptH = (bucket.exemptCount / chartMax) * chartPlotH;
                  const baseY = CHART_PAD_T + chartPlotH;
                  return (
                    <g key={bucket.startMinutes}>
                      {normalCount > 0 && (
                        <rect x={x + 1} y={baseY - normalH - exemptH} width={Math.max(1, bucketWidth - 2)} height={normalH} fill="#2563eb" />
                      )}
                      {bucket.exemptCount > 0 && (
                        <rect x={x + 1} y={baseY - normalH - exemptH} width={Math.max(1, bucketWidth - 2)} height={exemptH} fill="url(#exemptHatch)" />
                      )}
                    </g>
                  );
                })}
                <line x1={thresholdX} y1={CHART_PAD_T - 4} x2={thresholdX} y2={CHART_PAD_T + chartPlotH} stroke="#b91c1c" strokeWidth="1.5" strokeDasharray="5 4" />
                <text x={Math.min(Math.max(thresholdX, CHART_PAD_L + 24), CHART_W - CHART_PAD_R - 24)} y={CHART_PAD_T - 8} textAnchor="middle" fontSize="12" fontWeight="600" fill="#b91c1c">
                  {formatMinutes(summary.lateThresholdMinutes)}
                </text>
                {chartBuckets.map((bucket, i) =>
                  i % xLabelEvery === 0 ? (
                    <text key={`label-${bucket.startMinutes}`} x={CHART_PAD_L + i * bucketWidth + bucketWidth / 2} y={CHART_H - 8} textAnchor="middle" fontSize="11" fill="#64748b">
                      {formatMinutes(bucket.startMinutes)}
                    </text>
                  ) : null
                )}
              </svg>
              <div className="flex items-center gap-6 mt-2 text-sm text-slate-600">
                <span className="flex items-center gap-2"><span className="inline-block w-4 h-4 bg-blue-600 rounded-sm" /> وصول عادي/متأخر غير معفى</span>
                <span className="flex items-center gap-2"><span className="inline-block w-4 h-4 rounded-sm border border-amber-500 bg-amber-400" /> معفى (يوم استثنائي معتمد)</span>
                <span className="flex items-center gap-2"><span className="inline-block w-4 border-t-2 border-dashed border-red-700" /> بداية الدوام + السماح {formatMinutes(summary.lateThresholdMinutes)}</span>
              </div>
            </>
          )}
        </motion.div>

        {/* Attendance Records Table */}
        <motion.div
          variants={itemVariants}
          initial="hidden"
          animate="visible"
          className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden"
        >
          <div className="p-6 border-b border-slate-200">
            <h3 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
              <Calendar className="w-6 h-6 text-blue-600" />
              سجلات الحضور المتقدمة
            </h3>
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
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <AnimatePresence>
                  {records.map((record, index) => (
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
                          className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-full border ${getStatusColor(record.status)}`}
                        >
                          {getStatusIcon(record.status)}
                          {record.statusBadge.text}
                        </motion.span>
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
            
            {records.length === 0 && (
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
      </div>
    </div>
  );
}
