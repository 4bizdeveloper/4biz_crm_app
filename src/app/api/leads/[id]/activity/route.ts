import { NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/department-auth';
import { canAccessLead } from '@/lib/lead-access';
import { prisma } from '@/lib/prisma';

// GET /api/leads/[id]/activity — full audit trail for a lead.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id } = await params;

  const lead = await prisma.leads.findUnique({
    where: { id },
    select: {
      id: true,
      assigned_department: true,
      branch: true,
      assigned_employee_id: true,
      assigned_marketing_id: true,
      assigned_sales_id: true,
      assigned_dept_head_id: true,
    },
  });
  if (!lead) return NextResponse.json({ error: 'Lead not found.' }, { status: 404 });
  if (!canAccessLead(ctx, lead, 'read')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [activityRows, pipelineRows] = await Promise.all([
    prisma.lead_activities.findMany({
      where: { lead_id: id },
      select: {
        id: true, activity_type: true, subject: true, details: true, department: true,
        activity_at: true,
        employees: { select: { id: true, first_name: true, last_name: true, email: true } },
      },
      orderBy: { activity_at: 'desc' },
      take: 200,
    }),
    prisma.lead_pipeline_history.findMany({
      where: { lead_id: id },
      select: {
        id: true, from_status: true, to_status: true, from_department: true,
        to_department: true, note: true, changed_at: true,
        employees: { select: { id: true, first_name: true, last_name: true } },
      },
      orderBy: { changed_at: 'desc' },
      take: 100,
    }),
  ]);

  return NextResponse.json({
    activities: activityRows.map(({ employees, ...row }) => ({ ...row, employee: employees })),
    pipeline: pipelineRows.map(({ employees, ...row }) => ({ ...row, employee: employees })),
  });
}
