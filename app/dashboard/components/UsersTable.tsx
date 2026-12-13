"use client";

import { useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import { Search, Plus, Edit, Trash2, X, User, Mail, Shield, RotateCcw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/fetcher';
import { PASSWORD_POLICY_HINT, passwordPolicyError } from '@/lib/password';

interface Employee {
  id: number;
  name: string;
  email: string;
  role: string;
  departmentId: number;
  isActive: boolean;
  department?: {
    name: string;
  };
}

interface Department {
  id: number;
  name: string;
}

const emptySubscribe = () => () => undefined;

export default function UsersTable() {
  const router = useRouter();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [employeeToEdit, setEmployeeToEdit] = useState<Employee | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    role: 'EMPLOYEE',
    departmentId: '',
    password: ''
  });
  // mounted بعد الهيدريشن فقط — بلا setState داخل effect
  const isMounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [user, setUser] = useState<{ role?: string } | null>(null);
  const [disableModal, setDisableModal] = useState<{ open: boolean; employee: Employee | null }>({
    open: false,
    employee: null,
  });

  useEffect(() => {
    const fetchUser = async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          setUser(data.user);
        }
      } catch (error) {
        console.error('Error fetching user:', error);
      }
    };
    fetchUser();
  }, []);

  const fetchEmployees = useCallback(async () => {
    try {
      const response = await apiFetch('/api/employees?status=all');
      if (response.ok) {
        const data = await response.json();
        setEmployees(data);
      }
    } catch (error) {
      console.error('Error fetching employees:', error);
    }
    setLoading(false);
  }, []);

  const fetchDepartments = useCallback(async () => {
    try {
      const response = await apiFetch('/api/departments');
      if (response.ok) {
        const data = await response.json();
        setDepartments(data);
      }
    } catch (error) {
      console.error('Error fetching departments:', error);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await fetchEmployees();
      await fetchDepartments();
    })();
  }, [fetchEmployees, fetchDepartments]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setPasswordError('');

    // في الإضافة كلمة المرور مطلوبة، وفي التعديل الفراغ يعني الإبقاء على الحالية.
    if (!employeeToEdit || formData.password.length > 0) {
      const passwordValidation = passwordPolicyError(formData.password);
      if (passwordValidation) {
        setPasswordError(passwordValidation);
        return;
      }
    }

    setLoading(true);

    try {
      const url = '/api/employees';
      const method = employeeToEdit ? 'PATCH' : 'POST';
      const payload: {
        name: string;
        email: string;
        role: string;
        departmentId: string;
        password?: string;
        id?: number;
      } = {
        name: formData.name,
        email: formData.email,
        role: formData.role,
        departmentId: formData.departmentId,
        ...(formData.password ? { password: formData.password } : {}),
        ...(employeeToEdit ? { id: employeeToEdit.id } : {}),
      };
      
      const response = await apiFetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const message =
          typeof data.error === 'string'
            ? data.error
            : employeeToEdit
              ? 'تعذّر تعديل الموظف، يرجى المحاولة لاحقاً'
              : 'تعذّر إضافة الموظف، يرجى المحاولة لاحقاً';
        if (message.includes('كلمة المرور')) {
          setPasswordError(message);
        } else {
          setFormError(message);
        }
        return;
      }

      await fetchEmployees();
      router.refresh();
      setIsModalOpen(false);
      setEmployeeToEdit(null);
      setFormError('');
      setPasswordError('');
      setFormData({
        name: '',
        email: '',
        role: 'EMPLOYEE',
        departmentId: '',
        password: ''
      });
    } catch {
      setFormError('تعذّر الاتصال بالخادم، يرجى المحاولة لاحقاً');
    } finally {
      setLoading(false);
    }
  };

  const handleEdit = (employee: Employee) => {
    setEmployeeToEdit(employee);
    setFormError('');
    setPasswordError('');
    setFormData({
      name: employee.name,
      email: employee.email,
      role: employee.role,
      departmentId: employee.departmentId.toString(),
      password: ''
    });
    setIsModalOpen(true);
  };

  const openDisableModal = (employee: Employee) => {
    setDisableModal({ open: true, employee });
  };

  const confirmDisable = async () => {
    if (!disableModal.employee) return;
    try {
      const response = await apiFetch(`/api/employees/${disableModal.employee.id}`, {
        method: 'DELETE',
      });
      if (response.ok) {
        await fetchEmployees();
      }
    } catch (error) {
      console.error('Error disabling employee:', error);
    } finally {
      setDisableModal({ open: false, employee: null });
    }
  };

  const handleRestore = async (employee: Employee) => {
    try {
      const response = await apiFetch(`/api/employees/${employee.id}/restore`, {
        method: 'POST',
      });
      if (response.ok) {
        await fetchEmployees();
      }
    } catch (error) {
      console.error('Error restoring employee:', error);
    }
  };

  const handleAddEmployee = () => {
    setFormError('');
    setPasswordError('');
    setIsModalOpen(true);
  };

  const filteredEmployees = employees.filter(employee =>
    employee.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    employee.email.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (!isMounted) {
    return <div className="flex justify-center items-center h-64">Loading...</div>;
  }

  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm">
      <div className="p-6 border-b border-slate-200">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold text-slate-900">إدارة الموظفين</h2>
          {user?.role === 'ADMIN' && (
            <button
              onClick={handleAddEmployee}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors relative z-50"
            >
              <Plus className="w-5 h-5" />
              إضافة موظف
            </button>
          )}
        </div>
      </div>

      <div className="p-6">
        <div className="relative">
          <Search className="absolute right-3 top-1/2 transform -translate-y-1/2 text-slate-400 w-5 h-5" />
          <input
            type="text"
            placeholder="البحث عن موظف..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pr-10 pl-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
        </div>
      </div>

      <div className="w-full max-w-full overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="text-right px-6 py-3 text-sm font-medium text-slate-900">الموظف</th>
              <th className="text-right px-6 py-3 text-sm font-medium text-slate-900">البريد الإلكتروني</th>
              <th className="text-right px-6 py-3 text-sm font-medium text-slate-900">القسم</th>
              <th className="text-right px-6 py-3 text-sm font-medium text-slate-900">الدور</th>
              <th className="text-right px-6 py-3 text-sm font-medium text-slate-900">الحالة</th>
              {user?.role === 'ADMIN' && (
                <th className="text-right px-6 py-3 text-sm font-medium text-slate-900">الإجراءات</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {loading ? (
              <tr>
                <td colSpan={user?.role === 'ADMIN' ? 6 : 5} className="text-center py-8 text-slate-600">
                  جاري التحميل...
                </td>
              </tr>
            ) : filteredEmployees.length === 0 ? (
              <tr>
                <td colSpan={user?.role === 'ADMIN' ? 6 : 5} className="text-center py-8 text-slate-600">
                  لا توجد بيانات
                </td>
              </tr>
            ) : (
              filteredEmployees.map((employee) => (
                <tr key={employee.id} className={`hover:bg-slate-50 transition-colors ${employee.isActive === false ? 'opacity-60 bg-slate-50/50' : ''}`}>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 bg-slate-100 rounded-full flex items-center justify-center">
                        <User className="w-5 h-5 text-slate-600" />
                      </div>
                      <div>
                        <div className="font-medium text-slate-900">{employee.name}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2 text-slate-600">
                      <Mail className="w-4 h-4" />
                      {employee.email}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-slate-600">
                    {employee.department?.name || 'غير محدد'}
                  </td>
                  <td className="px-6 py-4">
                    <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${
                      employee.role === 'ADMIN' 
                        ? 'bg-purple-100 text-purple-700' 
                        : 'bg-blue-100 text-blue-700'
                    }`}>
                      <Shield className="w-3 h-3" />
                      {employee.role === 'ADMIN' ? 'مدير' : 'موظف'}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${
                      employee.isActive === false
                        ? 'bg-slate-100 text-slate-500'
                        : 'bg-green-100 text-green-700'
                    }`}>
                      {employee.isActive === false ? 'معطّل' : 'نشط'}
                    </span>
                  </td>
                  {user?.role === 'ADMIN' && (
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleEdit(employee)}
                          className="p-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                          title="تعديل"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                        {employee.isActive === false ? (
                          <button
                            onClick={() => handleRestore(employee)}
                            className="p-2 text-green-600 hover:bg-green-50 rounded-lg transition-colors"
                            title="إعادة التفعيل"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        ) : (
                          <button
                            onClick={() => openDisableModal(employee)}
                            className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            title="تعطيل"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setIsModalOpen(false)} />
          <div className="bg-white relative w-full max-w-2xl p-8 border border-slate-200 rounded-lg shadow-xl">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-slate-900">
                {employeeToEdit ? "تعديل الموظف" : "إضافة موظف"}
              </h3>
              <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X size={20} />
              </button>
            </div>
            
            <form onSubmit={handleSubmit} className="space-y-5">
              {formError && (
                <div
                  role="alert"
                  className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700"
                >
                  {formError}
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">الاسم الكامل</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  placeholder="أدخل الاسم الكامل"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">البريد الإلكتروني</label>
                <input
                  type="email"
                  required
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  placeholder="name@company.com"
                  disabled={!!employeeToEdit}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">الدور</label>
                  <select
                    value={formData.role}
                    onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  >
                    <option value="EMPLOYEE">موظف</option>
                    <option value="ADMIN">مدير</option>
                  </select>
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">القسم</label>
                  <select
                    value={formData.departmentId}
                    onChange={(e) => setFormData({ ...formData, departmentId: e.target.value })}
                    className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    required
                  >
                    <option value="">اختر القسم</option>
                    {departments.map((dept) => (
                      <option key={dept.id} value={dept.id}>
                        {dept.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">كلمة المرور</label>
                <input
                  type="password"
                  value={formData.password}
                  onChange={(e) => {
                    setFormData({ ...formData, password: e.target.value });
                    if (passwordError) setPasswordError('');
                  }}
                  className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
                    passwordError ? 'border-red-400' : 'border-slate-200'
                  }`}
                  placeholder={employeeToEdit ? "اتركها فارغة للإبقاء على كلمة المرور الحالية" : "أدخل كلمة المرور"}
                  required={!employeeToEdit}
                  autoComplete="new-password"
                  aria-invalid={passwordError ? true : undefined}
                  aria-describedby="users-password-hint"
                />
                <p id="users-password-hint" className="mt-1 text-xs text-slate-500">
                  {PASSWORD_POLICY_HINT}
                </p>
                {passwordError && (
                  <p className="mt-1 text-sm text-red-600" role="alert">
                    {passwordError}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                >
                  {loading ? 'جاري الحفظ...' : (employeeToEdit ? 'تحديث' : 'إضافة')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {disableModal.open && disableModal.employee && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setDisableModal({ open: false, employee: null })} />
          <div className="bg-white relative w-full max-w-sm p-6 border border-slate-200 rounded-lg shadow-xl">
            <h3 className="text-lg font-bold text-slate-900 mb-2">تعطيل الموظف</h3>
            <p className="text-slate-600 mb-6">
              هل أنت متأكد من تعطيل حساب <span className="font-medium text-slate-900">{disableModal.employee.name}</span>؟ لن يتمكن من تسجيل الدخول، لكن سجلاته التاريخية (الحضور والإجازات) ستبقى محفوظة.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setDisableModal({ open: false, employee: null })}
                className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
              >
                إلغاء
              </button>
              <button
                onClick={confirmDisable}
                className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
              >
                تعطيل
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
