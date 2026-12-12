import { NextResponse } from 'next/server';
import type { Prisma, ProjectStatus } from '@prisma/client';
import { canAccessDepartment, getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';
import { prismaJson } from '@/lib/prisma-json';

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAccessDepartment(ctx, 'Operations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const data = await prisma.projects.findMany({
    orderBy: { due_date: { sort: 'asc', nulls: 'last' } },
  });
  return NextResponse.json(prismaJson({ data }));
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAccessDepartment(ctx, 'Operations') || !isDepartmentHead(ctx)) return NextResponse.json({ error: 'Only Operations leads can create projects.' }, { status: 403 });
  const body = await request.json();
  try {
    const data = await prisma.projects.create({ data: {
      client_name: body.clientName,
      project_name: body.projectName,
      budget: body.budget ?? 0,
      assigned_to: body.assignedTo ?? null,
      start_date: body.startDate ? new Date(body.startDate as string) : new Date(),
      due_date: body.dueDate ? new Date(body.dueDate as string) : null,
      description: body.description ?? null,
      status: (body.status ?? 'Planning') as ProjectStatus,
    } as unknown as Prisma.projectsCreateInput });
    return NextResponse.json(prismaJson({ success: true, data }), { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create project.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAccessDepartment(ctx, 'Operations') || !isDepartmentHead(ctx)) return NextResponse.json({ error: 'Only Operations leads can update projects.' }, { status: 403 });
  const body = await request.json();
  if (!body.projectId) return NextResponse.json({ error: 'projectId is required' }, { status: 400 });
  const updates: Record<string, unknown> = {};
  for (const [from, to] of [['clientName','client_name'],['projectName','project_name'],['budget','budget'],['assignedTo','assigned_to'],['startDate','start_date'],['dueDate','due_date'],['description','description'],['status','status']] as const) if (body[from] !== undefined) updates[to] = body[from];
  if (typeof updates.start_date === 'string') updates.start_date = new Date(updates.start_date);
  if (typeof updates.due_date === 'string') updates.due_date = updates.due_date ? new Date(updates.due_date) : null;
  try {
    const data = await prisma.projects.update({ where: { id: String(body.projectId) }, data: updates as unknown as Prisma.projectsUpdateInput });
    return NextResponse.json(prismaJson({ success: true, data }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to update project.' }, { status: 500 });
  }
}
