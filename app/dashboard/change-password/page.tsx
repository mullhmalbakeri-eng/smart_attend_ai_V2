"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/fetcher";
import { PASSWORD_POLICY_HINT, passwordPolicyError } from "@/lib/password";

export default function ChangePasswordPage() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [newPasswordError, setNewPasswordError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setNewPasswordError("");
    setSuccess("");

    if (!currentPassword) {
      setError("كلمة المرور الحالية مطلوبة");
      return;
    }
    const passwordError = passwordPolicyError(newPassword);
    if (passwordError) {
      setNewPasswordError(passwordError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("تأكيد كلمة المرور غير مطابق");
      return;
    }

    setSaving(true);
    try {
      const response = await apiFetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof data.error === "string" ? data.error : "تعذّر تغيير كلمة المرور");
      }

      setSuccess("تم تغيير كلمة المرور. سجّل الدخول مجدداً.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");

      try {
        await apiFetch("/api/auth/logout", { method: "POST" });
      } catch {
        // إبطال الجلسة تم خادمياً؛ تسجيل الخروج يمسح الكوكي إن وُجد
      }
      window.setTimeout(() => router.replace("/login"), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر تغيير كلمة المرور");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-lg mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">تغيير كلمة المرور</h1>
        <p className="text-sm text-slate-600 mt-1">ستُبطل كل الجلسات القديمة بعد التغيير.</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 bg-white border border-slate-200 rounded-xl p-4">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">كلمة المرور الحالية</span>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
            className="w-full p-2 border rounded"
            required
          />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">كلمة المرور الجديدة</span>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => {
              setNewPassword(e.target.value);
              if (newPasswordError) setNewPasswordError("");
            }}
            autoComplete="new-password"
            className={`w-full p-2 border rounded ${newPasswordError ? 'border-red-400' : ''}`}
            required
            aria-invalid={newPasswordError ? true : undefined}
            aria-describedby="new-password-hint"
          />
          <span id="new-password-hint" className="block text-xs text-slate-500">
            {PASSWORD_POLICY_HINT}
          </span>
          {newPasswordError && (
            <span className="block text-sm text-red-600" role="alert">
              {newPasswordError}
            </span>
          )}
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">تأكيد كلمة المرور الجديدة</span>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            className="w-full p-2 border rounded"
            required
          />
        </label>

        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        {success && <p className="text-sm text-green-600" role="status">{success}</p>}

        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
        >
          {saving ? "جاري الحفظ..." : "تغيير كلمة المرور"}
        </button>
      </form>
    </div>
  );
}
