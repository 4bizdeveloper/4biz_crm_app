import { NextResponse } from 'next/server';
import type { InvoiceStatus, Prisma } from '@prisma/client';
import { canAccessDepartment, getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';
import { prismaJson } from '@/lib/prisma-json';

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAccessDepartment(ctx, 'Finance') || !isDepartmentHead(ctx)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const [invoices, leads] = await Promise.all([
    prisma.invoices.findMany({
      include: {
        leads: { select: { id: true, name: true, company: true } },
        projects: { select: { id: true, project_name: true } },
      },
      orderBy: { due_date: 'asc' },
    }),
    prisma.leads.findMany({
      select: { id: true, name: true, company: true, value: true, payment_status: true, status: true },
      orderBy: { value: 'desc' },
    }),
  ]);
  return NextResponse.json(prismaJson({
    invoices: invoices.map(({ leads, projects, ...invoice }) => ({ ...invoice, lead: leads, project: projects })),
    leads,
  }));
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAccessDepartment(ctx, 'Finance') || !isDepartmentHead(ctx)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = await request.json();
  try {
    const data = await prisma.invoices.create({ data: {
      lead_id: body.leadId ?? null,
      project_id: body.projectId ?? null,
      client_name: body.clientName,
      amount: body.amount ?? 0,
      tax_amount: body.taxAmount ?? 0,
      status: (body.status ?? 'Draft') as InvoiceStatus,
      due_date: new Date(body.dueDate as string),
      created_by: ctx.employeeId,
    } as unknown as Prisma.invoicesCreateInput });
    return NextResponse.json(prismaJson({ success: true, data }), { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create invoice.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAccessDepartment(ctx, 'Finance') || !isDepartmentHead(ctx)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = await request.json();
  if (!body.invoiceId) return NextResponse.json({ error: 'invoiceId is required' }, { status: 400 });
  const updates: Record<string, unknown> = {};
  for (const [from, to] of [['status','status'],['amount','amount'],['taxAmount','tax_amount'],['dueDate','due_date']] as const) if (body[from] !== undefined) updates[to] = body[from];
  if (typeof updates.due_date === 'string') updates.due_date = new Date(updates.due_date);
  try {
    const data = await prisma.invoices.update({ where: { id: String(body.invoiceId) }, data: updates as unknown as Prisma.invoicesUpdateInput });
    return NextResponse.json(prismaJson({ success: true, data }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to update invoice.' }, { status: 500 });
  }
}
