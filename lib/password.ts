// سياسة كلمة المرور الموحدة خادمياً — تُستخدم في إنشاء/تعديل الموظفين وتغيير كلمة المرور الذاتي.
// الحد الأدنى 8 أحرف؛ لا توجد أي كلمة افتراضية (رفض الغياب صريح في الراوترات).
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

// قائمة قصيرة من كلمات المرور الشائعة جداً — تُرفض حتى لو بلغت الحد الأدنى.
// المقارنة تتم بعد trim وتحويل الأحرف إلى صغيرة.
export const COMMON_PASSWORDS = [
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  '11111111',
  '00000000',
  'qwerty123',
  'admin123',
  'iloveyou',
] as const;

/** نص إرشاد يظهر دائماً تحت حقل كلمة المرور. */
export const PASSWORD_POLICY_HINT = `كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD_LENGTH} أحرف، وتجنّب الكلمات الشائعة مثل 12345678.`;

/** يعيد رسالة خطأ عربية عند المخالفة، وnull عند القبول. */
export function passwordPolicyError(password: unknown): string | null {
  if (typeof password !== 'string' || password.length === 0) {
    return 'كلمة المرور مطلوبة';
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD_LENGTH} أحرف`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `كلمة المرور طويلة جداً (الحد الأقصى ${MAX_PASSWORD_LENGTH} حرفاً)`;
  }
  const normalized = password.trim().toLowerCase();
  if ((COMMON_PASSWORDS as readonly string[]).includes(normalized)) {
    return 'كلمة المرور شائعة جداً وغير آمنة، اختر كلمة مرور أقوى';
  }
  return null;
}
