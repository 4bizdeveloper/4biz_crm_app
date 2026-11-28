import { NextResponse } from 'next/server';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { hashPassword } from '@/lib/password';

function canManage(ctx: Awaited<ReturnType<typeof getAuthContext>>) {
  return ctx.isAdmin || (ctx.department === 'HR' && isDepartmentHead(ctx));
}

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canManage(ctx)) return NextResponse.json({ error: 'Only HR leads or Super Admin can manage customer accounts.' }, { status: 403 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  const { data, error } = await supabaseAdmin.from('customer_accounts')
    .select('id,email,customer_name,lead_id,project_id,is_active,must_change_password,last_login_at,created_at')
    .order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: 'Unable to load customer accounts.' }, { status: 500 });
  const { data: projects } = await supabaseAdmin.from('projects').select('id,project_name,client_name,status').order('created_at', { ascending: false }).limit(500);
  return NextResponse.json({ data: data ?? [], projects: projects ?? [] });
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canManage(ctx)) return NextResponse.json({ error: 'Only HR leads or Super Admin can create customer accounts.' }, { status: 403 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const email = String(body.email || '').trim().toLowerCase();
  const customerName = String(body.customer_name || '').trim();
  const password = String(body.password || '');
  if (!email || !customerName || password.length < 10) return NextResponse.json({ error: 'Customer name, email and a temporary password of at least 10 characters are required.' }, { status: 400 });
  const { hash, salt } = await hashPassword(password);
  const { data, error } = await supabaseAdmin.from('customer_accounts').insert({
    email, customer_name: customerName, password_hash: hash, password_salt: salt,
    lead_id: body.lead_id || null, project_id: body.project_id || null,
    created_by: ctx.employeeId, must_change_password: true,
  }).select('id,email,customer_name,lead_id,project_id,is_active,must_change_password,created_at').single();
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'A customer account already exists for this email.' : 'Unable to create customer account.' }, { status: 400 });
  await supabaseAdmin.from('customer_activity').insert({
    customer_account_id: data.id, project_id: data.project_id, activity_type: 'account_created',
    title: 'Customer portal activated', description: 'A customer portal account was created.',
    visible_to_customer: true, created_by_employee_id: ctx.employeeId,
  });
  return NextResponse.json({ data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canManage(ctx)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: { id?: string; is_active?: boolean };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  if (!body.id || typeof body.is_active !== 'boolean') return NextResponse.json({ error: 'Account id and active status are required.' }, { status: 400 });
  const { data, error } = await supabaseAdmin.from('customer_accounts').update({ is_active: body.is_active, updated_at: new Date().toISOString() })
    .eq('id', body.id).select('id,email,customer_name,is_active').maybeSingle();
  if (error || !data) return NextResponse.json({ error: 'Unable to update customer account.' }, { status: 400 });
  return NextResponse.json({ data });
}
