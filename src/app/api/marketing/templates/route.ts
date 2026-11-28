import { NextResponse } from 'next/server';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
const db = getSupabaseAdmin();

import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

function allowed(ctx: Awaited<ReturnType<typeof getAuthContext>>) { return ctx.isAdmin || (ctx.department === 'Marketing' && isDepartmentHead(ctx)); }

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (ctx.department !== 'Marketing' && !ctx.isAdmin) return NextResponse.json({ error: 'Marketing access required.' }, { status: 403 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  const { data, error } = await db.from('message_templates').select('*').order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: 'Unable to load templates.' }, { status: 500 });
  return NextResponse.json({ data: data ?? [] });
}
export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!allowed(ctx)) return NextResponse.json({ error: 'Only Marketing leads or Super Admin can manage templates.' }, { status: 403 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const name = String(body.name || '').trim(), channel = String(body.channel || ''), text = String(body.body || '').trim();
  if (!name || !text || !['email','whatsapp'].includes(channel)) return NextResponse.json({ error: 'Name, supported channel and message body are required.' }, { status: 400 });
  const { data, error } = await db.from('message_templates').insert({
    name, channel, trigger_event: body.trigger_event || 'manual', subject: channel === 'email' ? (body.subject || name) : null,
    body: text, is_active: body.is_active !== false, created_by: ctx.employeeId,
  }).select('*').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data }, { status: 201 });
}
export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!allowed(ctx)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: { id?: string; is_active?: boolean };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  if (!body.id || typeof body.is_active !== 'boolean') return NextResponse.json({ error: 'Template id and active state are required.' }, { status: 400 });
  const { data, error } = await db.from('message_templates').update({ is_active: body.is_active, updated_at: new Date().toISOString() }).eq('id', body.id).select('*').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data });
}
