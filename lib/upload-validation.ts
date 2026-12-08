import { randomUUID } from 'crypto';

export const MAX_UPLOAD_FILE_SIZE_BYTES = 5 * 1024 * 1024;

// الأنواع المسموحة: النوع المعلَن يُطابق، والنوع الحقيقي يُفحص من محتوى الملف
export const ALLOWED_UPLOAD_FORMATS_BY_MIME_TYPE: Record<string, string> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export function uploadSizeError(size: number): string | null {
  return size > MAX_UPLOAD_FILE_SIZE_BYTES
    ? 'حجم الملف كبير جداً. الحد الأقصى 5 ميجابايت'
    : null;
}

export function uploadMimeTypeError(mimeType: string): string | null {
  return Object.prototype.hasOwnProperty.call(ALLOWED_UPLOAD_FORMATS_BY_MIME_TYPE, mimeType)
    ? null
    : 'نوع الملف غير مدعوم. الرجاء رفع صورة (JPEG, PNG, WebP, GIF)';
}

export function uploadContentTypeError(mimeType: string, actualFormat: string | undefined): string | null {
  return actualFormat === ALLOWED_UPLOAD_FORMATS_BY_MIME_TYPE[mimeType]
    ? null
    : 'محتوى الملف لا يطابق نوعه، أو صورة غير صالحة';
}

/** اسم ملف يولّده الخادم فقط — لا يأتي أي جزء منه من المستخدم. */
export function generateSafeUploadFilename(): string {
  return `${randomUUID()}.webp`;
}
