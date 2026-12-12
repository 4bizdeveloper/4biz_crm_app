import { NextResponse } from 'next/server';
import type { DepartmentType, Prisma } from '@prisma/client';
import { getAuthContext } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';
import { prismaJson } from '@/lib/prisma-json';

function canAssignMarketingLeads(ctx: Awaited<ReturnType<typeof getAuthContext>>) {
  return ctx.isAdmin || (ctx.department === 'Marketing' && ['Admin', 'DeptHead'].includes(ctx.userRole));
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();

  if (!ctx.employeeId && !ctx.isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!canAssignMarketingLeads(ctx)) {
    return NextResponse.json(
      { error: 'Only Super Admin or Marketing Admin can assign leads to Marketing employees.' },
      { status: 403 }
    );
  }

  const body = await request.json();
  const leadId = String(body.leadId || body.id || '');
  const marketingEmployeeId = String(body.marketingEmployeeId || '');

  if (!leadId || !marketingEmployeeId) {
    return NextResponse.json(
      { error: 'Lead and Marketing employee are required.' },
      { status: 400 }
    );
  }

  const [lead, employee] = await Promise.all([
    prisma.leads.findUnique({
      where: { id: leadId },
      select: { id: true, status: true, assigned_department: true, assigned_marketing_id: true },
    }),
    prisma.employees.findUnique({
      where: { id: marketingEmployeeId },
      select: { id: true, first_name: true, last_name: true, email: true, department_type: true, user_role: true, status: true },
    }),
  ]);

  if (!lead) {
    return NextResponse.json({ error: 'Lead not found.' }, { status: 404 });
  }

  if (!employee) {
    return NextResponse.json({ error: 'Marketing employee not found.' }, { status: 404 });
  }

  if (employee.department_type !== 'Marketing' || employee.status !== 'Active' || employee.user_role !== 'Employee') {
    return NextResponse.json(
      { error: 'The selected assignee must be an active Marketing employee, not a Marketing admin or department head.' },
      { status: 400 }
    );
  }

  const changes = {
    assigned_marketing_id: employee.id,
    assigned_department: 'Marketing' as DepartmentType,
    status: lead.status === 'New' || !lead.status ? 'Assigned' : lead.status,
    last_activity_at: new Date(),
  };

  try {
    const data = await prisma.leads.update({ where: { id: leadId }, data: changes as Prisma.leadsUpdateInput });
    return NextResponse.json(prismaJson({ data }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to assign lead.' }, { status: 400 });
  }
}
