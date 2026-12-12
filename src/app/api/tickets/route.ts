import { NextResponse } from 'next/server';
import type { Prisma, TicketPriority, TicketStatus } from '@prisma/client';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const data = await prisma.tickets.findMany({
    where: !ctx.isAdmin && !isDepartmentHead(ctx) ? { assigned_to: ctx.employeeId } : undefined,
    orderBy: { created_at: 'desc' },
  });
  return NextResponse.json({ data });
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json();
  const payload = {
    title: body.title, client_name: body.client_name ?? body.clientName,
    assigned_to: body.assigned_to ?? body.assignedTo ?? ctx.employeeId,
    priority: (body.priority ?? 'Medium') as TicketPriority,
    status: (body.status ?? 'Open') as TicketStatus,
  };
  try {
    const data = await prisma.tickets.create({ data: payload as unknown as Prisma.ticketsCreateInput });
    return NextResponse.json({ data }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create ticket.' }, { status: 400 });
  }
}
