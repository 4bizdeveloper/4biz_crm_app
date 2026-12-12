import { NextResponse } from 'next/server';
import type { DepartmentType, Prisma } from '@prisma/client';
import { canAccessDepartment, getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import type { Department } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';

export async function GET(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const department = params.get('department') ?? ctx.department;
  if (!department || !canAccessDepartment(ctx, department as Department)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const data = await prisma.department_tasks.findMany({
    where: {
      department: department as DepartmentType,
      ...(!ctx.isAdmin && !isDepartmentHead(ctx)
        ? { assigned_to: ctx.employeeId }
        : params.get('employeeId') ? { assigned_to: params.get('employeeId') } : {}),
      ...(params.get('completed') === 'false' ? { is_completed: false } : {}),
    },
    include: {
      employees: { select: { id: true, first_name: true, last_name: true, email: true } },
      leads: { select: { id: true, name: true, company: true, email: true } },
    },
    orderBy: { scheduled_at: 'asc' },
  });
  return NextResponse.json({ data: data.map(({ employees, leads, ...task }) => ({ ...task, assigned_employee: employees, lead: leads })) });
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json();
  const department = typeof body.department === 'string' ? body.department : ctx.department;
  if (!department || !canAccessDepartment(ctx, department as Department) || !isDepartmentHead(ctx)) return NextResponse.json({ error: 'Only department leads can create department tasks.' }, { status: 403 });
  try {
    const data = await prisma.department_tasks.create({ data: {
    title: body.title, description: body.description ?? null, department,
    assigned_to: body.assignedTo ?? null, lead_id: body.leadId ?? null,
    scheduled_at: new Date(body.scheduledAt),
    } as unknown as Prisma.department_tasksCreateInput });
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create task.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json();
  if (!body.taskId) return NextResponse.json({ error: 'taskId is required' }, { status: 400 });
  const task = await prisma.department_tasks.findUnique({ where: { id: String(body.taskId) } });
  if (!task || !canAccessDepartment(ctx, task.department as Department)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  if (!ctx.isAdmin && !isDepartmentHead(ctx) && task.assigned_to !== ctx.employeeId) {
    return NextResponse.json({ error: 'You can only update tasks assigned to you.' }, { status: 403 });
  }

  const updates: Record<string, unknown> = {};
  for (const key of ['title', 'description', 'assigned_to', 'lead_id', 'scheduled_at', 'is_completed']) {
    if (body[key] !== undefined) updates[key] = body[key];
  }
  if (!ctx.isAdmin && !isDepartmentHead(ctx)) {
    delete updates.assigned_to;
    delete updates.lead_id;
  }

  for (const key of ['scheduled_at']) {
    if (typeof updates[key] === 'string' && updates[key]) updates[key] = new Date(updates[key] as string);
  }
  try {
    const data = await prisma.department_tasks.update({ where: { id: task.id }, data: updates as unknown as Prisma.department_tasksUpdateInput });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to update task.' }, { status: 500 });
  }
}
