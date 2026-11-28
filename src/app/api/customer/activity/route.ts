import { NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/department-auth';
import { canAccessCustomerProject } from '@/lib/customer-access';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: { accountId?: string; title?: string; description?: string; activityType?: string; visibleToCustomer?: boolean; progressPercent?: number };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const title = String(body.title || '').trim();
  const description = String(body.description || '').trim();
  if (!body.accountId || !title || title.length > 160 || description.length > 5000) return NextResponse.json({ error: 'Customer account, title and valid description are required.' }, { status: 400 });
  const { data: account } = await supabaseAdmin.from('customer_accounts').select('id,project_id').eq('id', body.accountId).maybeSingle();
  if (!account) return NextResponse.json({ error: 'Customer account not found.' }, { status: 404 });
  let assignedTo: string | null = null;
  if (account.project_id) {
    const { data: project } = await supabaseAdmin.from('projects').select('assigned_to').eq('id', account.project_id).maybeSingle();
    assignedTo = project?.assigned_to ?? null;
  }
  if (!canAccessCustomerProject(ctx, assignedTo)) return NextResponse.json({ error: 'You cannot update this customer project.' }, { status: 403 });
  if (body.progressPercent !== undefined) {
    const progress = Number(body.progressPercent);
    if (!Number.isInteger(progress) || progress < 0 || progress > 100) return NextResponse.json({ error: 'Progress must be a whole number from 0 to 100.' }, { status: 400 });
    if (account.project_id) {
      const { error: progressError } = await supabaseAdmin.from('projects').update({ progress_percent: progress }).eq('id', account.project_id);
      if (progressError) return NextResponse.json({ error: 'Unable to update project progress.' }, { status: 500 });
    }
  }
  const { data, error } = await supabaseAdmin.from('customer_activity').insert({
    customer_account_id: account.id, project_id: account.project_id, activity_type: body.activityType || 'project_update',
    title, description: description || null, visible_to_customer: body.visibleToCustomer !== false,
    created_by_employee_id: ctx.employeeId,
  }).select('*').single();
  if (error) return NextResponse.json({ error: 'Unable to save project update.' }, { status: 500 });
  return NextResponse.json({ data }, { status: 201 });
}
