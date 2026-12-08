"use client";

import { useState, useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { 
  Users, 
  FileText, 
  Settings, 
  LogOut, 
  LayoutDashboard,
  UserCheck,
  Calendar,
  ScanLine,
  Bell
} from 'lucide-react';
import { apiFetch } from '@/lib/fetcher';
import { formatDateTimeArabic } from '@/lib/format';

const menuItems = [
  {
    name: 'مسح الباركود',
    description: 'تسجيل الحضور بالكاميرا',
    href: '/dashboard/scan',
    icon: ScanLine,
    adminOnly: false
  },
  {
    name: 'لوحة التحكم',
    description: 'نظرة عامة على النظام',
    href: '/dashboard',
    icon: LayoutDashboard,
    adminOnly: true
  },
  {
    name: 'الموظفين',
    description: 'إدارة الموظفين والصلاحيات',
    href: '/dashboard/users',
    icon: Users,
    adminOnly: true
  },
  {
    name: 'شاشة الحضور الحية',
    description: 'مراقبة الحضور بشكل مباشر',
    href: '/dashboard/live-monitor',
    icon: UserCheck,
    adminOnly: true
  },
  {
    name: 'التقارير',
    description: 'عرض التقارير والإحصائيات',
    href: '/dashboard/reports',
    icon: FileText,
    adminOnly: true
  },
  {
    name: 'الإجازات',
    description: 'إدارة طلبات الإجازة',
    href: '/dashboard/leaves',
    icon: Calendar,
    adminOnly: false
  },
  {
    name: 'تغيير كلمة المرور',
    description: 'تغيير كلمة مرور حسابك',
    href: '/dashboard/change-password',
    icon: UserCheck,
    adminOnly: false
  },
  {
    name: 'الإعدادات',
    description: 'إعدادات النظام',
    href: '/dashboard/settings',
    icon: Settings,
    adminOnly: true
  }
];

interface Notification {
  id: number;
  type: string;
  message: string;
  link: string | null;
  read: boolean;
  createdAt: string;
}

interface SidebarProps {
  isOpen: boolean;
  onToggle: () => void;
}

export default function Sidebar({ isOpen, onToggle }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [userName, setUserName] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  // اسم الشركة من نفس مصدر التقارير (/api/company-settings) — الافتراضي فقط قبل وصول الاسم الفعلي
  const [companyName, setCompanyName] = useState('شركة الاتحاد');
  const [notifOpen, setNotifOpen] = useState(false);
  const prevUnreadCount = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // الصوت لا يُشغَّل إلا بعد فتحه بضغطة مستخدم (أول click) — بلا محاولات autoplay ترفضها المتصفحات
  const audioUnlockedRef = useRef(false);

  useEffect(() => {
    const loadUser = async () => {
      try {
        const res = await apiFetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          setUserRole(data.user.role);
          setUserName(data.user.name);
          setUserEmail(data.user.email);
        }
      } catch (error) {
        console.error('Failed to load user data:', error);
      } finally {
        setMounted(true);
      }
    };
    loadUser();

    const loadCompanyName = async () => {
      try {
        const res = await apiFetch('/api/company-settings');
        if (res.ok) {
          const data = await res.json();
          if (typeof data?.settings?.companyName === 'string' && data.settings.companyName.trim()) {
            setCompanyName(data.settings.companyName);
          }
        }
      } catch {
        // يبقى الافتراضي عند تعذّر الجلب
      }
    };
    loadCompanyName();
  }, []);

  useEffect(() => {
    audioRef.current = new Audio('/mixkit-correct-answer-tone-2870.wav');

    const unlockAudio = () => {
      audioUnlockedRef.current = true;
      audioRef.current?.play().then(() => {
        audioRef.current?.pause();
        if (audioRef.current) audioRef.current.currentTime = 0;
      }).catch(() => {});
      document.removeEventListener('click', unlockAudio);
    };

    document.addEventListener('click', unlockAudio);
    return () => document.removeEventListener('click', unlockAudio);
  }, []);

  useEffect(() => {
    const fetchNotifications = async (isFirstLoad = false) => {
      try {
        const res = await apiFetch('/api/notifications');
        if (res.ok) {
          const data = await res.json();
          setNotifications(data.notifications);

          if (!isFirstLoad && data.unreadCount > prevUnreadCount.current && audioUnlockedRef.current) {
            audioRef.current?.play().catch(() => {});
          }

          setUnreadCount(data.unreadCount);
          prevUnreadCount.current = data.unreadCount;
        }
      } catch (error) {
        console.error('Failed to load notifications:', error);
      }
    };

    fetchNotifications(true);

    // polling كل 30 ثانية، ويُوقف تماماً عندما يكون التبويب مخفياً
    let interval: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (interval === null) {
        interval = setInterval(() => fetchNotifications(), 30000);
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
        fetchNotifications();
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
  }, []);

  const markAsRead = async (id: number) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setUnreadCount((prev) => Math.max(0, prev - 1));
    await apiFetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
  };

  const markAllAsRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadCount(0);
    await apiFetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markAll: true }),
    });
  };

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  };

  // Static placeholder to prevent React freeze on mobile
  if (!mounted) {
    return <div className="w-72 h-screen bg-[#1e293b]" />;
  }

  return (
    <>
      {/* Sidebar Overlay for mobile */}
      {isOpen && (
        <div 
          className="lg:hidden fixed inset-0 bg-black/50 backdrop-blur-sm z-40"
          onClick={onToggle}
        />
      )}

      {/* Single Sidebar - Right Side with ODOO Deep Navy */}
      <aside className={`
        fixed top-0 right-0 h-full w-72 bg-[#1e293b] z-50
        flex flex-col
        transform transition-transform duration-300 ease-in-out
        ${isOpen ? 'translate-x-0' : 'translate-x-full'}
        lg:translate-x-0
        md:translate-x-full
      `}>
        
        {/* Sidebar Header */}
        <div className="p-6 border-b border-slate-700 relative">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl overflow-hidden flex items-center justify-center bg-white">
                <img src="/logo.png" alt="شعار الشركة" className="w-full h-full object-cover" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">{companyName}</h2>
                <p className="text-sm text-slate-400">Smart Attend AI</p>
              </div>
            </div>

            <button
              onClick={() => setNotifOpen(!notifOpen)}
              className="relative p-2 text-slate-300 hover:bg-slate-700 hover:text-white rounded-lg transition-colors"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          </div>

          {/* Notifications Dropdown */}
          {notifOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setNotifOpen(false)} />
              <div className="absolute top-full right-6 mt-2 w-80 bg-white rounded-xl shadow-xl border border-slate-200 z-50 max-h-96 overflow-hidden flex flex-col" dir="rtl">
                <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
                  <h3 className="font-bold text-slate-800">الإشعارات</h3>
                  {unreadCount > 0 && (
                    <button onClick={markAllAsRead} className="text-xs text-blue-600 hover:underline">
                      تعليم الكل كمقروء
                    </button>
                  )}
                </div>
                <div className="overflow-y-auto">
                  {notifications.length === 0 ? (
                    <p className="text-center text-slate-400 text-sm py-8">لا توجد إشعارات</p>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        onClick={() => {
                          markAsRead(n.id);
                          setNotifOpen(false);
                          if (n.link) router.push(n.link);
                        }}
                        className={`w-full text-right px-4 py-3 border-b border-slate-50 hover:bg-slate-50 transition-colors ${
                          !n.read ? 'bg-blue-50/50' : ''
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          {!n.read && <span className="w-2 h-2 mt-1.5 bg-blue-500 rounded-full flex-shrink-0" />}
                          <div className={n.read ? 'mr-4' : ''}>
                            <p className="text-sm text-slate-700">{n.message}</p>
                            <p className="text-xs text-slate-400 mt-1">
                              {formatDateTimeArabic(n.createdAt)}
                            </p>
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Navigation Menu */}
        <nav className="flex-1 p-4 overflow-y-auto">
          <ul className="space-y-2">
            {menuItems.map((item) => {
              const isActive = pathname === item.href;
              const Icon = item.icon;
              
              // RBAC: Hide admin-only items for non-admin users
              if (item.adminOnly && userRole !== "ADMIN") {
                return null;
              }
              
              return (
                <li key={item.name}>
                  <Link
                    href={item.href}
                    onClick={() => {
                      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                        onToggle();
                      }
                    }}
                    className={`
                      flex items-center gap-4 px-4 py-3 rounded-xl transition-all duration-200
                      ${isActive 
                        ? 'bg-blue-600 text-white shadow-lg' 
                        : 'text-slate-300 hover:bg-slate-700 hover:text-white'
                      }
                    `}
                  >
                    <div className={`
                      w-10 h-10 rounded-lg flex items-center justify-center
                      ${isActive 
                        ? 'bg-white/20' 
                        : 'bg-slate-600'
                      }
                    `}>
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="flex-1">
                      <p className="font-medium">{item.name}</p>
                      <p className="text-xs opacity-75">{item.description}</p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Sidebar Footer - User Profile */}
        <div className="p-4 border-t border-slate-700">
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="w-8 h-8 bg-slate-600 rounded-full flex items-center justify-center">
              <span className="text-sm font-medium text-white">
                {userName?.charAt(0) || '?'}
              </span>
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium text-white">{userName || '...'}</p>
              <p className="text-xs text-slate-400">{userEmail || ''}</p>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-slate-400 hover:bg-slate-700 hover:text-white transition-all duration-200"
          >
            <LogOut className="w-5 h-5" />
            <span>تسجيل الخروج</span>
          </button>
          <p className="text-center text-[11px] text-slate-500 mt-3">
            © {new Date().getFullYear()} جميع الحقوق محفوظة — mullhmalbakeri
          </p>
        </div>
      </aside>
    </>
  );
}
