import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { canAccessDepartment, canEditAssignedRecord, getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';
import { prismaJson } from '@/lib/prisma-json';

const departments = ['Marketing', 'Sales'] as const;
type Department = (typeof departments)[number];
const leadStatuses = ['New', 'Assigned', 'Contacted', 'Follow-up', 'Qualified', 'Converted', 'Disqualified'] as const;
type LeadStatus = (typeof leadStatuses)[number];

function isLeadStatus(value: unknown): value is LeadStatus { return typeof value === 'string' && leadStatuses.includes(value as LeadStatus); }
function canManageDepartment(ctx: Awaited<ReturnType<typeof getAuthContext>>, department: Department) { return ctx.isAdmin || (ctx.department === department && isDepartmentHead(ctx)); }

export async function GET(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { searchParams } = new URL(request.url);
  const department = (searchParams.get('department') ?? ctx.department ?? 'Sales') as Department;
  if (!departments.includes(department) || !canAccessDepartment(ctx, department)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const where: Record<string, unknown> = department === 'Marketing'
    ? { assigned_department: 'Marketing' }
    : { assigned_department: 'Sales', is_high_conversion_probable: true };
  const employeeId = searchParams.get('employeeId');
  if (employeeId) where[department === 'Marketing' ? 'assigned_marketing_id' : 'assigned_sales_id'] = employeeId;
  if (searchParams.get('highConversion') === 'true') where.is_high_conversion_probable = true;
  if (searchParams.get('today') === 'true') {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    where.OR = [
      { follow_up_date: { gte: start, lt: end } },
      { call_scheduled_at: { gte: start, lt: end } },
    ];
  }
  const data = await prisma.leads.findMany({ where: where as Prisma.leadsWhereInput, orderBy: { last_activity_at: 'desc' } });
  return NextResponse.json(prismaJson({ data }));
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json();
  const { leadId, action } = body as { leadId?: string; action?: string };
  if (!leadId || !action) return NextResponse.json({ error: 'leadId and action are required' }, { status: 400 });

  const lead = await prisma.leads.findUnique({ where: { id: leadId } });
  if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
  const payload: Record<string, unknown> = { last_activity_at: new Date() };
  const activityType = action;
  let activityDetails = '';

  if (action === 'marketing_assign') {
    if (!canManageDepartment(ctx, 'Marketing')) return NextResponse.json({ error: 'Only the Marketing lead or Super Admin can assign marketing employees' }, { status: 403 });
    payload.assigned_marketing_id = body.employeeId ?? null; payload.assigned_department = 'Marketing';
    if (body.employeeId) payload.status = 'Assigned';
    activityDetails = `Marketing assignment changed to ${body.employeeId ?? 'unassigned'}`;
  } else if (action === 'marketing_update') {
    if (!canEditAssignedRecord(ctx, lead.assigned_marketing_id) || (!ctx.isAdmin && ctx.department !== 'Marketing')) return NextResponse.json({ error: 'Only the assigned marketing employee, Marketing lead or Super Admin can update this lead' }, { status: 403 });
    if (body.status !== undefined && !isLeadStatus(body.status)) return NextResponse.json({ error: 'Invalid lead status' }, { status: 400 });
    payload.status = body.status ?? lead.status;
    payload.marketing_notes = body.notes ?? lead.marketing_notes;
    if (typeof body.isHighConversion === 'boolean') payload.is_high_conversion_probable = body.isHighConversion;
    if (body.conversionProbability !== undefined) payload.conversion_probability = Math.max(0, Math.min(100, Number(body.conversionProbability) || 0));
    if (body.pipelineStage !== undefined) payload.marketing_pipeline_stage = String(body.pipelineStage);
    if (body.nextAction !== undefined) payload.next_action = body.nextAction || null;
    if (body.nextActionAt !== undefined) payload.next_action_at = body.nextActionAt ? new Date(body.nextActionAt) : null;
    activityDetails = body.notes || body.pipelineStage || 'Marketing lead updated';
  } else if (action === 'transfer_to_sales') {
    if (!canManageDepartment(ctx, 'Marketing')) return NextResponse.json({ error: 'Only the Marketing lead or Super Admin can transfer leads to Sales' }, { status: 403 });
    if (!lead.is_high_conversion_probable) return NextResponse.json({ error: 'Only high-conversion leads can be transferred' }, { status: 400 });
    payload.assigned_department = 'Sales'; payload.assigned_dept_head_id = body.salesLeadId ?? null; payload.assigned_sales_id = null; payload.status = 'Qualified';
    payload.qualified_at = new Date(); activityDetails = 'Lead handed over from Marketing to Sales';
  } else if (action === 'sales_assign') {
    if (!canManageDepartment(ctx, 'Sales') || lead.assigned_department !== 'Sales') return NextResponse.json({ error: 'Only the Sales lead or Super Admin can assign sales employees' }, { status: 403 });
    payload.assigned_sales_id = body.employeeId ?? null; if (body.employeeId) payload.status = 'Assigned';
    activityDetails = `Sales assignment changed to ${body.employeeId ?? 'unassigned'}`;
  } else if (action === 'sales_update') {
    if (!canEditAssignedRecord(ctx, lead.assigned_sales_id) || (!ctx.isAdmin && ctx.department !== 'Sales')) return NextResponse.json({ error: 'Only the assigned sales employee, Sales lead or Super Admin can update this lead' }, { status: 403 });
    if (body.status !== undefined && !isLeadStatus(body.status)) return NextResponse.json({ error: 'Invalid lead status' }, { status: 400 });
    payload.status = body.status ?? lead.status; payload.sales_notes = body.notes ?? lead.sales_notes;
    if (body.salesPipelineStage !== undefined) payload.sales_pipeline_stage = String(body.salesPipelineStage);
    if (body.followUpDate !== undefined) payload.follow_up_date = body.followUpDate ? new Date(body.followUpDate) : null;
    if (body.callScheduledAt !== undefined) payload.call_scheduled_at = body.callScheduledAt ? new Date(body.callScheduledAt) : null;
    if (body.nextAction !== undefined) payload.next_action = body.nextAction || null;
    if (body.nextActionAt !== undefined) payload.next_action_at = body.nextActionAt ? new Date(body.nextActionAt) : null;
    if (body.status === 'Contacted') payload.last_contacted_at = new Date();
    if (body.status === 'Qualified' && !lead.qualified_at) payload.qualified_at = new Date();
    if (body.status === 'Converted') payload.converted_at = new Date();
    activityDetails = body.notes || body.salesPipelineStage || 'Sales lead updated';
  } else return NextResponse.json({ error: 'Invalid action' }, { status: 400 });

  try {
    const data = await prisma.leads.update({ where: { id: leadId }, data: payload as Prisma.leadsUpdateInput });
    await prisma.lead_activities.create({ data: {
      lead_id: leadId,
      employee_id: ctx.employeeId,
      department: ctx.department ?? (action.startsWith('marketing') || action === 'transfer_to_sales' ? 'Marketing' : 'Sales'),
      activity_type: activityType,
      details: activityDetails,
    } as unknown as Prisma.lead_activitiesCreateInput });
    return NextResponse.json(prismaJson({ success: true, data }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to update lead.' }, { status: 500 });
  }
}
