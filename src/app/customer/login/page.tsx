'use client';

import { FormEvent, useState } from 'react';

export default function CustomerLoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch('/api/customer/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to sign in.');
      window.location.href = '/customer';
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to sign in.'); }
    finally { setBusy(false); }
  }
  return <main className="min-h-screen bg-slate-950 flex items-center justify-center p-5"><form onSubmit={submit} className="w-full max-w-md rounded-3xl bg-white p-8 shadow-2xl space-y-5"><div><p className="text-xs font-bold uppercase tracking-widest text-teal-700">4Biz Customer Portal</p><h1 className="mt-2 text-3xl font-black text-slate-900">Welcome back</h1><p className="mt-2 text-sm text-slate-500">Sign in to follow your project and contact our team.</p></div>{error&&<p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}<label className="block text-sm font-semibold text-slate-700">Email<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} className="mt-2 w-full rounded-xl border p-3 font-normal"/></label><label className="block text-sm font-semibold text-slate-700">Password<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} className="mt-2 w-full rounded-xl border p-3 font-normal"/></label><button disabled={busy} className="w-full rounded-xl bg-teal-700 p-3 font-bold text-white disabled:opacity-50">{busy?'Signing in…':'Sign in'}</button><p className="text-center text-xs text-slate-400">Your account is provided by the 4Biz team.</p></form></main>;
}
