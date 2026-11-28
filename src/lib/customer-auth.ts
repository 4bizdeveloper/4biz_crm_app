import { cookies } from 'next/headers';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

export type CustomerSession = { sub: string; exp: number };

function secret() {
  const value = process.env.CRM_SESSION_SECRET;
  if (!value) throw new Error('CRM_SESSION_SECRET must be configured for customer portal sessions');
  return value;
}

function encode(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decode(value: string) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}

async function sign(value: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const result = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  let binary = '';
  new Uint8Array(result).forEach(b => { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function createCustomerSessionToken(customerId: string) {
  const body = encode(JSON.stringify({ sub: customerId, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7 }));
  return body + '.' + await sign(body);
}

export async function verifyCustomerSessionToken(token?: string): Promise<CustomerSession | null> {
  if (!token) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  try {
    const expected = await sign(body);
    if (signature.length !== expected.length) return null;
    let diff = 0;
    for (let i = 0; i < signature.length; i++) diff |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
    if (diff !== 0) return null;
    const session = JSON.parse(decode(body)) as CustomerSession;
    return session.sub && session.exp > Math.floor(Date.now() / 1000) ? session : null;
  } catch {
    return null;
  }
}

export async function getCustomerAuthContext() {
  const store = await cookies();
  const session = await verifyCustomerSessionToken(store.get('customer_session')?.value);
  if (!session) return null;
  const db = supabaseAdmin;
  if (!db) throw new Error('Server-side Supabase service key is required for customer portal');
  const { data, error } = await db.from('customer_accounts')
    .select('id,email,customer_name,lead_id,project_id,is_active,must_change_password')
    .eq('id', session.sub).maybeSingle();
  if (error || !data || !data.is_active) return null;
  return data;
}
