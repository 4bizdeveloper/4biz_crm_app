import { NextResponse } from 'next/server';
import type { Prisma, ProjectStatus } from '@prisma/client';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';
import { prismaJson } from '@/lib/prisma-json';

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const where: { assigned_to?: string | null } = {};
  if (!ctx.isAdmin) {
    if (!(ctx.department === 'Operations' && isDepartmentHead(ctx))) where.assigned_to = ctx.employeeId;
  }
  const data = await prisma.projects.findMany({
    where,
    orderBy: { due_date: { sort: 'asc', nulls: 'last' } },
  });
  return NextResponse.json(prismaJson({ data }));
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!ctx.isAdmin && (!isDepartmentHead(ctx) || ctx.department !== 'Operations')) return NextResponse.json({ error: 'Only Operations leads can create projects.' }, { status: 403 });
  const body = await request.json();
  try {
    const data = await prisma.projects.create({ data: {
    client_name: body.clientName, project_name: body.projectName, budget: body.budget ?? 0,
    assigned_to: body.assignedTo ?? ctx.employeeId, start_date: body.startDate,
    due_date: body.dueDate ? new Date(body.dueDate) : null,
    description: body.description ?? null,
    status: (body.status ?? 'Planning') as ProjectStatus,
    } as unknown as Prisma.projectsCreateInput });
    return NextResponse.json(prismaJson({ data }), { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create project.' }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json();
  const project = await prisma.projects.findUnique({ where: { id: String(body.projectId ?? '') } });
  if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  if (!ctx.isAdmin && !(isDepartmentHead(ctx) && ctx.department === 'Operations') && project.assigned_to !== ctx.employeeId) return NextResponse.json({ error: 'You can only update projects assigned to you.' }, { status: 403 });
  const updates: Record<string, unknown> = {};
  for (const [from, to] of [['clientName','client_name'],['projectName','project_name'],['budget','budget'],['assignedTo','assigned_to'],['startDate','start_date'],['dueDate','due_date'],['description','description'],['status','status']] as const) if (body[from] !== undefined) updates[to] = body[from];
  try {
    for (const field of ['start_date', 'due_date']) {
      const value = updates[field];
      if (typeof value === 'string') updates[field] = value ? new Date(value) : null;
    }
    const data = await prisma.projects.update({ where: { id: project.id }, data: updates as unknown as Prisma.projectsUpdateInput });
    return NextResponse.json(prismaJson({ data }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to update project.' }, { status: 400 });
  }
}
