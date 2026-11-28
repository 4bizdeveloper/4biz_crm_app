import { NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/department-auth';
import { canAccessCustomerProject } from '@/lib/customer-access';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

const db = getSupabaseAdmin();


export async function GET(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!db) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  const accountId = new URL(request.url).searchParams.get('accountId');
  if (!accountId) return NextResponse.json({ error: 'Customer account id is required.' }, { status: 400 });
  const { data: account } = await db.from('customer_accounts').select('id,project_id').eq('id', accountId).maybeSingle();
  if (!account) return NextResponse.json({ error: 'Customer account not found.' }, { status: 404 });
  let assignedTo: string | null = null;
  if (account.project_id) {
    const { data: project } = await db.from('projects').select('assigned_to').eq('id', account.project_id).maybeSingle();
    assignedTo = project?.assigned_to ?? null;
  }
  if (!canAccessCustomerProject(ctx, assignedTo)) return NextResponse.json({ error: 'You cannot access this customer conversation.' }, { status: 403 });
  const { data, error } = await db.from('customer_messages').select('*').eq('customer_account_id', accountId).order('created_at', { ascending: true }).limit(300);
  if (error) return NextResponse.json({ error: 'Unable to load messages.' }, { status: 500 });
  return NextResponse.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!db) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: { accountId?: string; message?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const accountId = String(body.accountId || '');
  const message = String(body.message || '').trim();
  if (!accountId || !message || message.length > 5000) return NextResponse.json({ error: 'Customer account and message (max 5,000 characters) are required.' }, { status: 400 });
  const { data: account } = await db.from('customer_accounts').select('id,project_id').eq('id', accountId).maybeSingle();
  if (!account) return NextResponse.json({ error: 'Customer account not found.' }, { status: 404 });
  let assignedTo: string | null = null;
  if (account.project_id) {
    const { data: project } = await db.from('projects').select('assigned_to').eq('id', account.project_id).maybeSingle();
    assignedTo = project?.assigned_to ?? null;
  }
  if (!canAccessCustomerProject(ctx, assignedTo)) return NextResponse.json({ error: 'You cannot reply to this customer.' }, { status: 403 });
  const { data, error } = await db.from('customer_messages').insert({
    customer_account_id: accountId, project_id: account.project_id, sender_type: 'employee',
    sender_employee_id: ctx.employeeId, message,
  }).select('*').single();
  if (error) return NextResponse.json({ error: 'Unable to send reply.' }, { status: 500 });
  return NextResponse.json({ data }, { status: 201 });
}
