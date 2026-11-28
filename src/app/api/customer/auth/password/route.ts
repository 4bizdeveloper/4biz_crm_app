import { NextResponse } from 'next/server';
import { getCustomerAuthContext } from '@/lib/customer-auth';
import { hashPassword } from '@/lib/password';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

const db = getSupabaseAdmin();


export async function PATCH(request: Request) {
  const customer = await getCustomerAuthContext();
  if (!customer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  let body: { password?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const password = String(body.password || '');
  if (password.length < 10) return NextResponse.json({ error: 'Password must contain at least 10 characters.' }, { status: 400 });
  const { hash, salt } = await hashPassword(password);
  const { error } = await db!.from('customer_accounts')
    .update({ password_hash: hash, password_salt: salt, must_change_password: false, updated_at: new Date().toISOString() })
    .eq('id', customer.id);
  if (error) return NextResponse.json({ error: 'Unable to update password.' }, { status: 500 });
  return NextResponse.json({ success: true });
}
