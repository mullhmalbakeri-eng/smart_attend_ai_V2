import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { passwordPolicyError } from '@/lib/password';
import bcrypt from 'bcryptjs';
import { apiServerError } from '@/lib/api-error';

// لا يُرجَع حقل password أبداً
const employeeSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  departmentId: true,
  isActive: true,
  annualLeaveBalance: true,
  createdAt: true,
  department: { select: { id: true, name: true } },
} as const;

// جلب الموظفين النشطين فقط (?status=all يعيد الجميع — لعرض المعطّلين أيضاً)
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const status = url.searchParams.get('status');

    const employees = await prisma.employee.findMany({
      where: status === 'all' ? {} : { isActive: true },
      select: employeeSelect,
      orderBy: { name: 'asc' },
    });
    return NextResponse.json(employees, { status: 200 });
  } catch (error) {
    return apiServerError('GET /api/employees error:', error);
  }
}

// إضافة موظف جديد
export async function POST(req: Request) {
  try {
    const data = await req.json();
    const departmentId = Number(data.departmentId);
    if (!data?.name || !data?.email || !departmentId) {
      return NextResponse.json(
        { error: "name, email, and departmentId are required" },
        { status: 400 }
      );
    }

    // كلمة المرور إلزامية وبحد أدنى 8 أحرف خادمياً — لا افتراضي أبداً
    const passwordError = passwordPolicyError(data.password);
    if (passwordError) {
      return NextResponse.json({ error: passwordError }, { status: 400 });
    }
    const hashedPassword = await bcrypt.hash(data.password, 10);

    const employee = await prisma.employee.create({
      data: {
        name: data.name,
        email: data.email,
        password: hashedPassword,
        role: data.role || 'EMPLOYEE',
        departmentId,
      },
      select: employeeSelect,
    });
    return NextResponse.json(employee, { status: 201 });
  } catch (error: unknown) {
    // تفاصيل Prisma تُسجَّل هنا فقط؛ والرد عربي عام بلا تفاصيل داخلية
    return apiServerError('POST /api/employees error:', error, {
      message: 'تعذّر إضافة الموظف، يرجى المحاولة لاحقاً',
      status: 400,
    });
  }
}

// تعديل موظف
export async function PATCH(req: Request) {
  try {
    const data = await req.json();
    const id = Number(data.id);
    const departmentId = Number(data.departmentId);
    if (!id || !data?.name || !data?.email || !departmentId) {
      return NextResponse.json(
        { error: "id, name, email, and departmentId are required" },
        { status: 400 }
      );
    }

    // سياسة كلمة المرور الموحدة خادمياً — إذا قُدمت كلمة جديدة فيجب أن تمرّ.
    // السلسلة الفارغة في التعديل تعني «الإبقاء على كلمة المرور الحالية».
    if (data.password !== undefined && data.password !== '') {
      const passwordError = passwordPolicyError(data.password);
      if (passwordError) {
        return NextResponse.json({ error: passwordError }, { status: 400 });
      }
    }

    const newRole = data.role || 'EMPLOYEE';
    const existing = await prisma.employee.findUnique({
      where: { id },
      select: { role: true },
    });
    // تغيير كلمة المرور أو الدور يُبطل كل الجلسات الأقدم للموظف فوراً
    const invalidatesSessions = Boolean(data.password) || existing?.role !== newRole;

    const employee = await prisma.employee.update({
      where: { id },
      data: {
        name: data.name,
        role: newRole,
        departmentId,
        ...(data.password
          ? { password: await bcrypt.hash(data.password, 10), failedLoginAttempts: 0, lockedUntil: null }
          : {}),
        ...(invalidatesSessions ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: employeeSelect,
    });

    return NextResponse.json(employee, { status: 200 });
  } catch (error: unknown) {
    return apiServerError('PATCH /api/employees error:', error, {
      message: 'تعذّر تعديل الموظف، يرجى المحاولة لاحقاً',
      status: 400,
    });
  }
}
