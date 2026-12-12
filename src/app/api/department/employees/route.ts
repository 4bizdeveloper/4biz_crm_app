import { NextResponse } from 'next/server';
import type { DepartmentType } from '@prisma/client';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';

export async function GET(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const searchParams = new URL(request.url).searchParams;
  const department = searchParams.get('department') ?? ctx.department;
  const roleFilter = searchParams.get('role');

  const canListRequestedDepartment = ctx.isAdmin || (ctx.department === department && (isDepartmentHead(ctx) || ctx.userRole === 'Admin'));
  if (!department || !canListRequestedDepartment) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const data = await prisma.employees.findMany({
    where: {
      department_type: department as DepartmentType,
      status: 'Active',
      ...(roleFilter === 'employee' ? { user_role: 'Employee' } : {}),
    },
    select: {
      id: true, first_name: true, last_name: true, email: true, phone: true,
      department: true, job_title: true, role: true, status: true, user_role: true,
      department_type: true, avatar_url: true, hire_date: true, created_at: true,
    },
    orderBy: { first_name: 'asc' },
  });

  return NextResponse.json({ data });
}
