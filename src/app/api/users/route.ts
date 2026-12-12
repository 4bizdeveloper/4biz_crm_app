import { NextResponse } from 'next/server';
import type { Prisma, DepartmentType } from '@prisma/client';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { hashPassword } from '@/lib/password';
import { prisma } from '@/lib/prisma';

const publicFields = {
  id: true, first_name: true, last_name: true, email: true, phone: true,
  department: true, job_title: true, role: true, status: true, hire_date: true,
  user_role: true, department_type: true, avatar_url: true, reports_to_id: true,
  employee_code: true, work_location: true, joined_at: true, notes: true, created_at: true,
} as const;

function canManageTarget(ctx: Awaited<ReturnType<typeof getAuthContext>>, department: string | null) {
  return ctx.isAdmin || (isDepartmentHead(ctx) && !!ctx.department && ctx.department === department);
}

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const data = await prisma.employees.findMany({
      where: ctx.isAdmin ? undefined : { department_type: ctx.department as DepartmentType },
      select: publicFields,
      orderBy: { created_at: 'desc' },
    });
    return NextResponse.json({ data, currentUser: { id: ctx.employeeId, role: ctx.userRole, department: ctx.department, isAdmin: ctx.isAdmin } });
  } catch {
    return NextResponse.json({ error: 'Unable to load users.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json();
  const department = String(body.department_type || body.department || ctx.department || '');
  if (!canManageTarget(ctx, department)) return NextResponse.json({ error: 'You can only manage users in your department.' }, { status: 403 });
  const requestedRole = String(body.user_role || 'Employee') === 'Admin' ? 'DeptHead' : String(body.user_role || 'Employee');
  if (!ctx.isAdmin && requestedRole !== 'Employee') return NextResponse.json({ error: 'Department leads can create employee accounts only.' }, { status: 403 });

  const password = String(body.password || 'changeMe123');
  const { hash, salt } = await hashPassword(password);
  const payload = {
    first_name: String(body.first_name || '').trim(),
    last_name: String(body.last_name || '').trim(),
    email: String(body.email || '').trim().toLowerCase(),
    phone: body.phone || null,
    department,
    department_type: department,
    job_title: body.job_title || null,
    role: body.role || 'Sales',
    user_role: requestedRole,
    status: body.status === 'Inactive' ? 'Terminated' : (body.status || 'Active'),
    password: null,
    password_hash: hash,
    password_salt: salt,
    reports_to_id: ctx.employeeId || body.reports_to_id || null,
    employee_code: body.employee_code || null,
    work_location: body.work_location || null,
    notes: body.notes || null,
  };
  if (!payload.first_name || !payload.last_name || !payload.email) return NextResponse.json({ error: 'First name, last name and email are required.' }, { status: 400 });
  try {
    const data = await prisma.employees.create({ data: payload as unknown as Prisma.employeesCreateInput, select: publicFields });
    return NextResponse.json({ data }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create user.' }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json();
  const id = String(body.id || '');
  if (!id) return NextResponse.json({ error: 'User id is required.' }, { status: 400 });
  const existing = await prisma.employees.findUnique({
    where: { id },
    select: { id: true, department_type: true, user_role: true },
  });
  if (!existing) return NextResponse.json({ error: 'User not found.' }, { status: 404 });
  if (!canManageTarget(ctx, existing.department_type)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const nextRole = String(body.user_role ?? existing.user_role) === 'Admin' ? 'DeptHead' : String(body.user_role ?? existing.user_role);
  if (!ctx.isAdmin && nextRole !== 'Employee') return NextResponse.json({ error: 'Department leads cannot elevate account privileges.' }, { status: 403 });

  const payload: Record<string, unknown> = {
    first_name: body.first_name,
    last_name: body.last_name,
    email: body.email,
    phone: body.phone || null,
    department: body.department || existing.department_type,
    department_type: body.department_type || existing.department_type,
    job_title: body.job_title || null,
    role: body.role || 'Sales',
    user_role: nextRole,
    status: body.status === 'Inactive' ? 'Terminated' : (body.status || 'Active'),
    reports_to_id: body.reports_to_id || ctx.employeeId || null,
    employee_code: body.employee_code || null,
    work_location: body.work_location || null,
    notes: body.notes || null,
  };
  if (body.password) {
    const { hash, salt } = await hashPassword(String(body.password));
    payload.password = null;
    payload.password_hash = hash;
    payload.password_salt = salt;
  }
  try {
    const data = await prisma.employees.update({ where: { id }, data: payload as unknown as Prisma.employeesUpdateInput, select: publicFields });
    return NextResponse.json({ data });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to update user.' }, { status: 400 });
  }
}


export async function DELETE(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.isAdmin) return NextResponse.json({ error: 'Only Super Admin can delete users.' }, { status: 403 });
  const body = await request.json();
  const id = String(body.id || '');
  if (!id) return NextResponse.json({ error: 'User id is required.' }, { status: 400 });
  if (id === ctx.employeeId) return NextResponse.json({ error: 'You cannot delete the account you are currently using.' }, { status: 400 });

  let data;
  try {
    data = await prisma.employees.update({
      where: { id },
      data: { status: 'Terminated', password: null, password_hash: null, password_salt: null },
      select: publicFields,
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
      return NextResponse.json({ error: 'User not found.' }, { status: 404 });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to delete user.' }, { status: 400 });
  }
  if (!data) return NextResponse.json({ error: 'User not found.' }, { status: 404 });
  return NextResponse.json({ data });
}
