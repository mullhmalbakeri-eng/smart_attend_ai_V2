"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Sidebar from "@/components/layout/sidebar";
import { ToastProvider } from "@/components/ui/toast";
import { apiFetch } from "@/lib/fetcher";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // يمنع تكرار الانتقال إلى /login (StrictMode أو إعادة التقييم)
  const redirectingToLogin = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    const loadUser = async () => {
      try {
        const res = await apiFetch('/api/auth/me', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (cancelled) return;
        if (res.ok) {
          const data = await res.json();
          if (cancelled) return;
          setUserRole(data.user.role);
          setLoadError(null);
          setMounted(true);
          return;
        }

        if (res.status === 401) {
          // مسح الكوكي المعطوب صراحة (قد لا يكون الخادم مسحه في كل المسارات) ثم تحويل مرة واحدة
          try {
            await apiFetch('/api/auth/logout', {
              method: 'POST',
              signal: AbortSignal.timeout(8000),
            });
          } catch {
            // المسح محاولة أخيرة — التحويل يتم على أي حال
          }
          if (cancelled) return;
          if (!redirectingToLogin.current) {
            redirectingToLogin.current = true;
            router.replace(
              pathname.startsWith('/dashboard')
                ? `/login?next=${encodeURIComponent(pathname)}`
                : '/login'
            );
          }
          return;
        }

        // 500 أو أي خطأ آخر: رسالة واضحة مع إعادة محاولة — لا تحميلاً أبدياً ولا تحويل خاطئ
        setLoadError('تعذّر التحقق من الجلسة بسبب خطأ من الخادم. حاول مجدداً بعد قليل.');
      } catch {
        if (cancelled) return;
        // انقطاع شبكة أو انتهاء مهلة الـ 8 ثوانٍ
        setLoadError('تعذّر الاتصال بالخادم للتحقق من الجلسة. تحقق من الاتصال ثم حاول مجدداً.');
      } finally {
        clearTimeout(timeoutId);
      }
    };
    loadUser();

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [router, loadAttempt]);

  useEffect(() => {
    if (!mounted) return;
    if (userRole && userRole.toUpperCase() !== "ADMIN") {
      if (
        pathname !== '/dashboard/scan' &&
        pathname !== '/dashboard/leaves' &&
        pathname !== '/dashboard/change-password'
      ) {
        router.push('/dashboard/scan');
      }
    }
  }, [mounted, userRole, pathname, router]);

  // إخفاء الـ Sidebar تماماً على صفحة الـ scan للموظفين
  const isEmployeeScanPage = pathname === '/dashboard/scan' && 
    userRole?.toUpperCase() !== 'ADMIN';

  if (loadError && !mounted) {
    return (
      <div className="flex items-center justify-center h-screen bg-white px-4">
        <div className="text-center max-w-md">
          <p className="text-lg font-semibold text-slate-900 mb-2">تعذّر تحميل لوحة التحكم</p>
          <p className="text-sm text-slate-600 mb-6">{loadError}</p>
          <button
            onClick={() => {
              setLoadError(null);
              setLoadAttempt((attempt) => attempt + 1);
            }}
            className="px-6 py-2.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium"
          >
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (!mounted) {
    return (
      <div className="flex items-center justify-center h-screen bg-white">
        <div className="text-lg text-slate-900">جاري التحميل...</div>
      </div>
    );
  }

  // Layout للموظف — بدون sidebar
  if (isEmployeeScanPage) {
    return (
      <div className="min-h-screen bg-[#f8fafc] w-full">
        {children}
      </div>
    );
  }

  // Layout للـ Admin — مع sidebar
  return (
    <ToastProvider>
      <div className="flex h-screen w-full bg-white overflow-hidden text-slate-900">
        {/* Sidebar — Desktop فقط */}
        <div className="hidden md:flex w-72 flex-shrink-0 z-50 no-print">
          <Sidebar isOpen={true} onToggle={() => setSidebarOpen(false)} />
        </div>

        {/* Mobile Sidebar Overlay */}
        {sidebarOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <div
              className="absolute inset-0 bg-black/50"
              onClick={() => setSidebarOpen(false)}
            />
            <div className="absolute right-0 top-0 h-full w-72 bg-white z-50">
              <Sidebar isOpen={true} onToggle={() => setSidebarOpen(false)} />
            </div>
          </div>
        )}

        {/* Main Content */}
        <main className="flex-1 overflow-y-auto bg-white relative">
          {/* Mobile Header */}
          <div className="md:hidden flex items-center justify-between p-4 border-b border-slate-200 bg-white sticky top-0 z-40">
            <button
              onClick={() => setSidebarOpen(true)}
              className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <span className="font-bold text-slate-900">Smart Attend AI</span>
            <div className="w-10" />
          </div>

          <div className="p-4 md:p-8">
            {children}
          </div>
        </main>
      </div>
    </ToastProvider>
  );
}