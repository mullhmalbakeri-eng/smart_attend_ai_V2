import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import sharp from "sharp";
import { verifySession } from "@/lib/auth";
import {
  MAX_UPLOAD_FILE_SIZE_BYTES,
  generateSafeUploadFilename,
  uploadContentTypeError,
  uploadMimeTypeError,
  uploadSizeError,
} from "@/lib/upload-validation";

export async function POST(req: NextRequest) {
  try {
    // دفاع متعمق داخل الراوتر — البوابة تفرض المدير، والراوتر يتحقق أيضاً
    const authToken = req.cookies.get('auth-token')?.value;
    const session = authToken ? await verifySession(authToken) : null;
    if (!session) {
      return NextResponse.json({ error: "غير مسجل دخول" }, { status: 401 });
    }
    if (session.role?.toUpperCase() !== 'ADMIN') {
      return NextResponse.json({ error: "غير مصرح لك بهذا الإجراء" }, { status: 403 });
    }

    // حد الحجم المبكر على الجسم كاملاً إن قدّمه العميل + حد على الملف نفسه بعد التحليل
    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_FILE_SIZE_BYTES + 1024 * 1024) {
        return NextResponse.json({ error: "حجم الملف كبير جداً. الحد الأقصى 5 ميجابايت" }, { status: 400 });
      }
    }

    const data = await req.formData();
    const file = data.get('file') as File;

    if (!file || typeof file === 'string') {
      return NextResponse.json({ error: "الرجاء اختيار ملف" }, { status: 400 });
    }

    // التحقق من الحجم (القيمة المعلَنة + المحتوى الفعلي بعد التحليل)
    const sizeError = uploadSizeError(file.size);
    if (sizeError) {
      return NextResponse.json({ error: sizeError }, { status: 400 });
    }

    // التحقق من نوع الملف المعلَن
    const mimeTypeError = uploadMimeTypeError(file.type);
    if (mimeTypeError) {
      return NextResponse.json({ error: mimeTypeError }, { status: 400 });
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    const actualSizeError = uploadSizeError(buffer.length);
    if (actualSizeError) {
      return NextResponse.json({ error: actualSizeError }, { status: 400 });
    }

    // إنشاء مجلد public/uploads إذا لم يكن موجوداً
    const uploadDir = path.join(process.cwd(), "public", "uploads");
    try {
      await mkdir(uploadDir, { recursive: true });
    } catch {
      // المجلد موجود مسبقاً - لا حاجة لإنشائه
    }

    // تحقق النوع الحقيقي من المحتوى، ثم تحويل إلى WebP 300×300. فشل أي خطوة = رفض (لا كتابة أصلية خام).
    let processedBuffer: Buffer;
    try {
      const metadata = await sharp(buffer).metadata();
      const contentTypeError = uploadContentTypeError(file.type, metadata.format);
      if (contentTypeError) {
        return NextResponse.json({ error: contentTypeError }, { status: 400 });
      }

      processedBuffer = Buffer.from(await sharp(buffer)
        .resize(300, 300, {
          fit: 'cover',
          position: 'center'
        })
        .webp({
          quality: 85,
          effort: 6
        })
        .toBuffer());
    } catch {
      return NextResponse.json({ error: "صورة غير صالحة أو تعذّر تحويلها" }, { status: 400 });
    }

    // اسم ملف يولّده الخادم فقط — لا يدخل أي مُدخل من المستخدم (userId/اسم الملف/...) في المسار
    const safeFilename = generateSafeUploadFilename();
    const filePath = path.join(uploadDir, safeFilename);
    await writeFile(filePath, processedBuffer);

    const relativePath = `/uploads/${safeFilename}`;

    return NextResponse.json({
      success: true,
      imagePath: relativePath,
      message: "تم رفع الصورة بنجاح"
    });
  } catch (error) {
    console.error("Upload error:", error);
    return NextResponse.json({
      error: "فشل رفع الصورة. الرجاء المحاولة مرة أخرى"
    }, { status: 500 });
  }
}
