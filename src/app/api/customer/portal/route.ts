import { NextResponse } from 'next/server';
import { getCustomerAuthContext } from '@/lib/customer-auth';
const db = getSupabaseAdmin();

import { getSupabaseAdmin } from '@/lib/db';


export async function GET() {
  const customer = await getCustomerAuthContext();
  if (!customer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const db = db!;
  const [projectResult, activityResult, messageResult] = await Promise.all([
    customer.project_id
      ? db.from('projects').select('*').eq('id', customer.project_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    db.from('customer_activity').select('id,project_id,activity_type,title,description,created_at')
      .eq('customer_account_id', customer.id).eq('visible_to_customer', true).order('created_at', { ascending: false }).limit(100),
    db.from('customer_messages').select('id,project_id,sender_type,message,read_at,created_at')
      .eq('customer_account_id', customer.id).order('created_at', { ascending: true }).limit(200),
  ]);
  if (projectResult.error || activityResult.error || messageResult.error) {
    return NextResponse.json({ error: 'Unable to load customer portal data.' }, { status: 500 });
  }
  return NextResponse.json({
    customer: { id: customer.id, email: customer.email, name: customer.customer_name, mustChangePassword: customer.must_change_password },
    project: projectResult.data,
    activity: activityResult.data ?? [],
    messages: messageResult.data ?? [],
  });
}

export async function POST(request: Request) {
  const customer = await getCustomerAuthContext();
  if (!customer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (customer.must_change_password) return NextResponse.json({ error: 'Change your temporary password before messaging the team.' }, { status: 403 });
  let body: { message?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const message = String(body.message || '').trim();
  if (!message || message.length > 5000) return NextResponse.json({ error: 'Message must be between 1 and 5,000 characters.' }, { status: 400 });
  const { data, error } = await db!.from('customer_messages').insert({
    customer_account_id: customer.id, project_id: customer.project_id, sender_type: 'customer', message,
  }).select('id,project_id,sender_type,message,created_at').single();
  if (error) return NextResponse.json({ error: 'Unable to send message.' }, { status: 500 });
  return NextResponse.json({ data }, { status: 201 });
}
