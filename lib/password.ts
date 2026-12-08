// سياسة كلمة المرور الموحدة خادمياً — تُستخدم في إنشاء/تعديل الموظفين وتغيير كلمة المرور الذاتي.
// الحد الأدنى 8 أحرف؛ لا توجد أي كلمة افتراضية (رفض الغياب صريح في الراوترات).
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

/** يعيد رسالة خطأ عربية عند المخالفة، وnull عند القبول. */
export function passwordPolicyError(password: unknown): string | null {
  if (typeof password !== 'string' || password.length === 0) {
    return 'كلمة المرور مطلوبة';
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `كلمة المرور طويلة جداً (الحد الأقصى ${MAX_PASSWORD_LENGTH} حرفاً)`;
  }
  return null;
}
