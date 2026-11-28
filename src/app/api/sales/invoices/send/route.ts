import { NextResponse } from 'next/server';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!ctx.isAdmin && !(['Sales','Finance'].includes(ctx.department || '') && isDepartmentHead(ctx))) return NextResponse.json({ error: 'Only Sales/Finance leads or Super Admin can send invoices.' }, { status: 403 });
  const db = supabaseAdmin;
  if (!db) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: { invoiceId?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  if (!body.invoiceId) return NextResponse.json({ error: 'Invoice id is required.' }, { status: 400 });
  const { data: invoice, error } = await db.from('invoices').select('id,client_name,amount,tax_amount,due_date,status,quotation_id').eq('id', body.invoiceId).maybeSingle();
  if (error || !invoice) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
  if (invoice.status !== 'Draft') return NextResponse.json({ error: 'Only draft invoices can be sent. This invoice may already have been sent.' }, { status: 409 });
  if (!invoice.quotation_id) return NextResponse.json({ error: 'Only invoices generated from approved quotations can be sent through this workflow.' }, { status: 400 });
  const { data: quote } = await db.from('quotations').select('client_email,quotation_number,status').eq('id', invoice.quotation_id).maybeSingle();
  if (!quote || quote.status !== 'Converted' || !quote.client_email) return NextResponse.json({ error: 'A converted approved quotation with a customer email is required.' }, { status: 400 });
  const key = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM_EMAIL;
  if (!key || !from) return NextResponse.json({ error: 'Email is not configured. Add RESEND_API_KEY and RESEND_FROM_EMAIL.' }, { status: 503 });
  const total = Number(invoice.amount) + Number(invoice.tax_amount);
  const html = '<h2>Invoice from 4Biz</h2><p>Dear ' + invoice.client_name.replace(/[<>]/g,'') + ',</p><p>Please find your invoice details below.</p><p><b>Invoice:</b> ' + invoice.id + '<br/><b>Quotation:</b> ' + quote.quotation_number + '<br/><b>Total:</b> ' + total.toFixed(2) + '<br/><b>Due date:</b> ' + invoice.due_date + '</p><p>Please contact our team if you have any questions.</p>';
  const response = await fetch('https://api.resend.com/emails', { method:'POST', headers:{ Authorization:'Bearer '+key, 'Content-Type':'application/json' }, body:JSON.stringify({ from, to:[quote.client_email], subject:'Invoice for '+quote.quotation_number, html }) });
  const result = await response.json();
  if (!response.ok) return NextResponse.json({ error: String(result.message || 'Email provider rejected the invoice.') }, { status: 502 });
  const { data, error: updateError } = await db.from('invoices').update({ status:'Sent' }).eq('id', invoice.id).eq('status','Draft').select('*').single();
  if (updateError || !data) return NextResponse.json({ error: 'Invoice email was sent, but invoice status could not be updated. Verify the email before retrying.' }, { status: 500 });
  return NextResponse.json({ data, providerMessageId: result.id || null });
}
