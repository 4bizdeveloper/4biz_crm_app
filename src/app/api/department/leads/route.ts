import { NextResponse } from 'next/server';
import { canAccessDepartment, canEditAssignedRecord, getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { triggerQualifiedLeadMessages } from '@/lib/marketing-automation';
const db = getSupabaseAdmin();

import { getSupabaseAdmin } from '@/lib/supabaseAdmin';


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

  let query = db.from('leads').select('*').order('last_activity_at', { ascending: false });
  query = department === 'Marketing'
    ? query.eq('assigned_department', 'Marketing')
    : query.eq('assigned_department', 'Sales').eq('is_high_conversion_probable', true);
  const employeeId = searchParams.get('employeeId');
  if (employeeId) query = query.eq(department === 'Marketing' ? 'assigned_marketing_id' : 'assigned_sales_id', employeeId);
  if (searchParams.get('highConversion') === 'true') query = query.eq('is_high_conversion_probable', true);
  if (searchParams.get('today') === 'true') {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    const from = start.toISOString(), to = end.toISOString();
    query = query.or(`and(follow_up_date.gte.${from},follow_up_date.lt.${to}),and(call_scheduled_at.gte.${from},call_scheduled_at.lt.${to})`);
  }
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data });
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json();
  const { leadId, action } = body as { leadId?: string; action?: string };
  if (!leadId || !action) return NextResponse.json({ error: 'leadId and action are required' }, { status: 400 });

  const { data: lead, error: leadError } = await db.from('leads').select('*').eq('id', leadId).single();
  if (leadError || !lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
  const payload: Record<string, unknown> = { last_activity_at: new Date().toISOString() };
  let activityType = action, activityDetails = '';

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
    if (body.nextActionAt !== undefined) payload.next_action_at = body.nextActionAt || null;
    if (typeof body.marketingConsent === 'boolean') { payload.marketing_consent = body.marketingConsent; payload.marketing_consent_at = body.marketingConsent ? new Date().toISOString() : null; }
    activityDetails = body.marketingConsent === true ? 'Marketing consent recorded' : body.marketingConsent === false ? 'Marketing consent withdrawn' : (body.notes || body.pipelineStage || 'Marketing lead updated');
  } else if (action === 'transfer_to_sales') {
    if (!canManageDepartment(ctx, 'Marketing')) return NextResponse.json({ error: 'Only the Marketing lead or Super Admin can transfer leads to Sales' }, { status: 403 });
    if (!lead.is_high_conversion_probable) return NextResponse.json({ error: 'Only high-conversion leads can be transferred' }, { status: 400 });
    payload.assigned_department = 'Sales'; payload.assigned_dept_head_id = body.salesLeadId ?? null; payload.assigned_sales_id = null; payload.status = 'Qualified';
    payload.qualified_at = new Date().toISOString(); activityDetails = 'Lead handed over from Marketing to Sales';
  } else if (action === 'sales_assign') {
    if (!canManageDepartment(ctx, 'Sales') || lead.assigned_department !== 'Sales') return NextResponse.json({ error: 'Only the Sales lead or Super Admin can assign sales employees' }, { status: 403 });
    payload.assigned_sales_id = body.employeeId ?? null; if (body.employeeId) payload.status = 'Assigned';
    activityDetails = `Sales assignment changed to ${body.employeeId ?? 'unassigned'}`;
  } else if (action === 'sales_update') {
    if (!canEditAssignedRecord(ctx, lead.assigned_sales_id) || (!ctx.isAdmin && ctx.department !== 'Sales')) return NextResponse.json({ error: 'Only the assigned sales employee, Sales lead or Super Admin can update this lead' }, { status: 403 });
    if (body.status !== undefined && !isLeadStatus(body.status)) return NextResponse.json({ error: 'Invalid lead status' }, { status: 400 });
    payload.status = body.status ?? lead.status; payload.sales_notes = body.notes ?? lead.sales_notes;
    if (body.salesPipelineStage !== undefined) payload.sales_pipeline_stage = String(body.salesPipelineStage);
    if (body.followUpDate !== undefined) payload.follow_up_date = body.followUpDate || null;
    if (body.callScheduledAt !== undefined) payload.call_scheduled_at = body.callScheduledAt || null;
    if (body.nextAction !== undefined) payload.next_action = body.nextAction || null;
    if (body.nextActionAt !== undefined) payload.next_action_at = body.nextActionAt || null;
    if (body.status === 'Contacted') payload.last_contacted_at = new Date().toISOString();
    if (body.status === 'Qualified' && !lead.qualified_at) payload.qualified_at = new Date().toISOString();
    if (body.status === 'Converted') payload.converted_at = new Date().toISOString();
    activityDetails = body.notes || body.salesPipelineStage || 'Sales lead updated';
  } else return NextResponse.json({ error: 'Invalid action' }, { status: 400 });

  const { data, error } = await db.from('leads').update(payload).eq('id', leadId).select('*').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await db.from('lead_activities').insert({ lead_id: leadId, employee_id: ctx.employeeId, department: ctx.department ?? (action.startsWith('marketing') || action === 'transfer_to_sales' ? 'Marketing' : 'Sales'), activity_type: activityType, details: activityDetails });
  if (action === 'marketing_update' && data.status === 'Qualified' && (lead.status !== 'Qualified' || (!lead.marketing_consent && data.marketing_consent)) && data.marketing_consent) {
    await triggerQualifiedLeadMessages(data, ctx.employeeId);
  }
  return NextResponse.json({ success: true, data });
}
