"use client";

import { useState, useEffect, useCallback } from 'react';
import { Calendar, Clock, CheckCircle, XCircle, AlertCircle, Send } from 'lucide-react';
import { apiFetch } from '@/lib/fetcher';
import { formatArabicDateShort } from '@/lib/format';

interface Employee {
  id: number;
  name: string;
  email: string;
}

interface LeaveRequest {
  id: number;
  type: string;
  startDate: string;
  endDate: string;
  reason: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewNote: string | null;
  createdAt: string;
  employee: Employee;
  reviewedBy: { id: number; name: string } | null;
}

const TYPE_LABELS: Record<string, string> = {
  ANNUAL: 'سنوية',
  SICK: 'مرضية',
  EMERGENCY: 'طارئة',
  UNPAID: 'بدون راتب',
};

const STATUS_STYLES: Record<string, string> = {
  PENDING: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  APPROVED: 'bg-green-50 text-green-700 border-green-200',
  REJECTED: 'bg-red-50 text-red-700 border-red-200',
};

const STATUS_LABELS: Record<string, string> = {
  PENDING: 'قيد المراجعة',
  APPROVED: 'موافق عليها',
  REJECTED: 'مرفوضة',
};

export default function LeavesPage() {
  const [role, setRole] = useState<string | null>(null);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [pendingDays, setPendingDays] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [rejectModal, setRejectModal] = useState<{ open: boolean; leaveId: number | null }>({
    open: false,
    leaveId: null,
  });
  const [rejectNote, setRejectNote] = useState('');

  const [form, setForm] = useState({
    type: 'ANNUAL',
    startDate: '',
    endDate: '',
    reason: '',
  });

  const loadData = useCallback(async (isBackground = false) => {
    if (!isBackground) setLoading(true);
    try {
      const meRes = await apiFetch('/api/auth/me');
      if (meRes.ok) {
        const meData = await meRes.json();
        setRole(meData.user.role);
      }

      const leavesRes = await apiFetch('/api/leaves');
      if (leavesRes.ok) {
        const data = await leavesRes.json();
        setLeaves(data.leaves);
        setBalance(data.availableAnnualLeave ?? data.annualLeaveBalance);
        setPendingDays(data.pendingAnnualDays ?? 0);
      }
    } catch (error) {
      console.error('Failed to load leaves:', error);
    } finally {
      if (!isBackground) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- جلب خارجي عند التحميل (loadData يضبط حالة التحميل)
    loadData();

    // polling كل 30 ثانية، ويُوقف تماماً عندما يكون التبويب مخفياً
    let interval: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (interval === null) {
        interval = setInterval(() => loadData(true), 30000);
      }
    };
    const stopPolling = () => {
      if (interval !== null) {
        clearInterval(interval);
        interval = null;
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadData(true);
        startPolling();
      } else {
        stopPolling();
      }
    };

    if (document.visibilityState === 'visible') startPolling();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');
    setSubmitting(true);

    try {
      const res = await apiFetch('/api/leaves', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();

      if (!res.ok) {
        setFormError(data.error || 'حدث خطأ أثناء تقديم الطلب');
        return;
      }

      setFormSuccess('تم تقديم طلب الإجازة بنجاح');
      setForm({ type: 'ANNUAL', startDate: '', endDate: '', reason: '' });
      loadData();
    } catch {
      setFormError('حدث خطأ أثناء تقديم الطلب');
    } finally {
      setSubmitting(false);
    }
  };

  const openRejectModal = (id: number) => {
    setRejectNote('');
    setRejectModal({ open: true, leaveId: id });
  };

  const confirmReject = async () => {
    if (rejectModal.leaveId === null) return;
    await submitReview(rejectModal.leaveId, 'REJECTED', rejectNote);
    setRejectModal({ open: false, leaveId: null });
  };

  const submitReview = async (id: number, status: 'APPROVED' | 'REJECTED', reviewNote = '') => {
    try {
      const res = await apiFetch(`/api/leaves/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reviewNote }),
      });
      if (res.ok) {
        loadData();
      } else {
        const data = await res.json();
        alert(data.error || 'حدث خطأ');
      }
    } catch {
      alert('حدث خطأ أثناء تحديث الطلب');
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-slate-500">جاري التحميل...</div>;
  }

  const isAdmin = role === 'ADMIN';

  return (
    <div className="p-6 space-y-6" dir="rtl">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">الإجازات</h1>
        <p className="text-slate-500">
          {isAdmin ? 'مراجعة والموافقة على طلبات إجازة الموظفين' : 'تقديم ومتابعة طلبات الإجازة'}
        </p>
      </div>

      {/* نموذج تقديم طلب - لكل المستخدمين */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-6">
        <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
          <Calendar className="w-5 h-5 text-blue-600" />
          تقديم طلب إجازة جديد
        </h2>

        {balance !== null && (
          <p className="text-sm text-slate-500 mb-4">
            رصيدك المتاح من الإجازات السنوية: <span className="font-bold text-blue-600">{balance}</span> يوم
            {pendingDays > 0 && (
              <span className="text-amber-600"> ({pendingDays} يوم محجوز لطلبات معلّقة)</span>
            )}
          </p>
        )}

        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-sm text-slate-600 mb-1">نوع الإجازة</label>
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className="w-full border border-slate-200 rounded-xl px-3 py-2"
            >
              <option value="ANNUAL">سنوية</option>
              <option value="SICK">مرضية</option>
              <option value="EMERGENCY">طارئة</option>
              <option value="UNPAID">بدون راتب</option>
            </select>
          </div>

          <div>
            <label className="block text-sm text-slate-600 mb-1">من تاريخ</label>
            <input
              type="date"
              required
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              className="w-full border border-slate-200 rounded-xl px-3 py-2"
            />
          </div>

          <div>
            <label className="block text-sm text-slate-600 mb-1">إلى تاريخ</label>
            <input
              type="date"
              required
              value={form.endDate}
              onChange={(e) => setForm({ ...form, endDate: e.target.value })}
              className="w-full border border-slate-200 rounded-xl px-3 py-2"
            />
          </div>

          <div>
            <label className="block text-sm text-slate-600 mb-1">السبب (اختياري)</label>
            <input
              type="text"
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              className="w-full border border-slate-200 rounded-xl px-3 py-2"
            />
          </div>

          {formError && (
            <div className="md:col-span-4 flex items-center gap-2 text-red-600 text-sm">
              <AlertCircle className="w-4 h-4" /> {formError}
            </div>
          )}
          {formSuccess && (
            <div className="md:col-span-4 flex items-center gap-2 text-green-600 text-sm">
              <CheckCircle className="w-4 h-4" /> {formSuccess}
            </div>
          )}

          <div className="md:col-span-4">
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 py-2.5 rounded-xl transition-all"
            >
              <Send className="w-4 h-4" />
              {submitting ? 'جاري الإرسال...' : 'تقديم الطلب'}
            </button>
          </div>
        </form>
      </div>

      {/* قائمة الطلبات */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-6">
        <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
          <Clock className="w-5 h-5 text-blue-600" />
          {isAdmin ? 'كل طلبات الإجازة' : 'طلباتي'}
        </h2>

        {leaves.length === 0 ? (
          <p className="text-slate-400 text-sm text-center py-8">لا توجد طلبات إجازة حتى الآن</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-slate-500 border-b border-slate-100">
                  {isAdmin && <th className="text-right py-2 px-3">الموظف</th>}
                  <th className="text-right py-2 px-3">النوع</th>
                  <th className="text-right py-2 px-3">من</th>
                  <th className="text-right py-2 px-3">إلى</th>
                  <th className="text-right py-2 px-3">السبب</th>
                  <th className="text-right py-2 px-3">الحالة</th>
                  {isAdmin && <th className="text-right py-2 px-3">إجراء</th>}
                </tr>
              </thead>
              <tbody>
                {leaves.map((leave) => (
                  <tr key={leave.id} className="border-b border-slate-50">
                    {isAdmin && (
                      <td className="py-3 px-3">
                        <p className="font-medium text-slate-700">{leave.employee.name}</p>
                        <p className="text-xs text-slate-400">{leave.employee.email}</p>
                      </td>
                    )}
                    <td className="py-3 px-3">{TYPE_LABELS[leave.type] || leave.type}</td>
                    <td className="py-3 px-3">{formatArabicDateShort(leave.startDate)}</td>
                    <td className="py-3 px-3">{formatArabicDateShort(leave.endDate)}</td>
                    <td className="py-3 px-3 text-slate-500">{leave.reason || '—'}</td>
                    <td className="py-3 px-3">
                      <span className={`inline-block px-3 py-1 rounded-full text-xs border ${STATUS_STYLES[leave.status]}`}>
                        {STATUS_LABELS[leave.status]}
                      </span>
                      {leave.status === 'REJECTED' && leave.reviewNote && (
                        <p className="text-xs text-slate-400 mt-1">{leave.reviewNote}</p>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-3">
                        {leave.status === 'PENDING' ? (
                          <div className="flex gap-2">
                            <button
                              onClick={() => submitReview(leave.id, 'APPROVED')}
                              className="p-2 bg-green-50 hover:bg-green-100 text-green-600 rounded-lg"
                              title="موافقة"
                            >
                              <CheckCircle className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => openRejectModal(leave.id)}
                              className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg"
                              title="رفض"
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {leave.reviewedBy ? `بواسطة ${leave.reviewedBy.name}` : '—'}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {rejectModal.open && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-6 w-full max-w-sm" dir="rtl">
            <h3 className="text-lg font-bold text-slate-800 mb-4">رفض طلب الإجازة</h3>
            <label className="block text-sm text-slate-600 mb-2">سبب الرفض (اختياري)</label>
            <textarea
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              rows={3}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 mb-5 focus:outline-none focus:ring-2 focus:ring-red-400"
              placeholder="اكتب السبب هنا..."
              autoFocus
            />
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setRejectModal({ open: false, leaveId: null })}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                onClick={confirmReject}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-medium"
              >
                تأكيد الرفض
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
