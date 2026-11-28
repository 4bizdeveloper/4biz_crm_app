import { NextResponse } from 'next/server';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
const db = getSupabaseAdmin();

import { getSupabaseAdmin } from '@/lib/supabaseAdmin';


function allowed(ctx: Awaited<ReturnType<typeof getAuthContext>>) {
  return ctx.isAdmin || (ctx.department === 'Marketing' && isDepartmentHead(ctx));
}
export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (ctx.department !== 'Marketing' && !ctx.isAdmin) return NextResponse.json({ error: 'Marketing access required.' }, { status: 403 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  const { data, error } = await db.from('marketing_campaigns').select('*').order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: 'Unable to load campaigns.' }, { status: 500 });
  return NextResponse.json({ data: data ?? [] });
}
export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!allowed(ctx)) return NextResponse.json({ error: 'Only Marketing leads or Super Admin can manage campaigns.' }, { status: 403 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const name = String(body.name || '').trim();
  if (!name) return NextResponse.json({ error: 'Campaign name is required.' }, { status: 400 });
  const { data, error } = await db.from('marketing_campaigns').insert({
    name, channel: body.channel || 'multi', platform: body.platform || null, source: body.source || null,
    objective: body.objective || null, budget: Number(body.budget || 0), spend: Number(body.spend || 0),
    currency: body.currency || 'AED', start_date: body.start_date || null, end_date: body.end_date || null,
    status: body.status || 'Draft', external_campaign_id: body.external_campaign_id || null,
    external_account_id: body.external_account_id || null, notes: body.notes || null, created_by: ctx.employeeId,
  }).select('*').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data }, { status: 201 });
}
export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!allowed(ctx)) return NextResponse.json({ error: 'Only Marketing leads or Super Admin can manage campaigns.' }, { status: 403 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const id = String(body.id || '');
  if (!id) return NextResponse.json({ error: 'Campaign id is required.' }, { status: 400 });
  const fields = ['name','channel','platform','source','objective','budget','spend','currency','start_date','end_date','status','external_campaign_id','external_account_id','notes'];
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const key of fields) if (body[key] !== undefined) patch[key] = body[key];
  const { data, error } = await db.from('marketing_campaigns').update(patch).eq('id', id).select('*').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data });
}
