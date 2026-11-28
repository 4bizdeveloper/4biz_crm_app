import { NextResponse } from 'next/server';
import { verifyPassword } from '@/lib/password';
import { createCustomerSessionToken } from '@/lib/customer-auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';


export async function POST(request: Request) {
  const db = getSupabaseAdmin();
  if (!db) return NextResponse.json({ error: 'Customer portal is not configured. Add the Supabase server service key.' }, { status: 503 });
  let body: { email?: string; password?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!email || !password) return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
  const { data, error } = await db.from('customer_accounts')
    .select('id,email,customer_name,password_hash,password_salt,is_active,must_change_password')
    .eq('email', email).maybeSingle();
  if (error || !data || !data.is_active || !(await verifyPassword(password, data.password_hash, data.password_salt))) {
    return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
  }
  await db.from('customer_accounts').update({ last_login_at: new Date().toISOString() }).eq('id', data.id);
  const token = await createCustomerSessionToken(data.id);
  const response = NextResponse.json({ customer: { id: data.id, email: data.email, name: data.customer_name, mustChangePassword: data.must_change_password } });
  response.cookies.set('customer_session', token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
    path: '/', maxAge: 60 * 60 * 24 * 7,
  });
  return response;
}
