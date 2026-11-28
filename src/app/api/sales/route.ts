import { NextResponse } from 'next/server';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';


function isSalesManager(ctx: Awaited<ReturnType<typeof getAuthContext>>) {
  return ctx.isAdmin || (ctx.department === 'Sales' && isDepartmentHead(ctx));
}
function authorized(ctx: Awaited<ReturnType<typeof getAuthContext>>) {
  return !!ctx.employeeId || ctx.isAdmin;
}

export async function GET(request: Request) {
  const ctx = await getAuthContext();
  if (!authorized(ctx)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (ctx.department !== 'Sales' && !ctx.isAdmin) return NextResponse.json({ error: 'Sales access required.' }, { status: 403 });
  const db = getSupabaseAdmin();
  if (!db) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  const url = new URL(request.url);
  const start = url.searchParams.get('start') || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0,10);
  const end = url.searchParams.get('end') || new Date().toISOString().slice(0,10);
  let targetQuery = db.from('sales_targets').select('*').gte('period_end', start).lte('period_start', end).order('period_start', { ascending: false });
  let quoteQuery = db.from('quotations').select('*,quotation_items(*)').order('created_at', { ascending: false });
  let invoiceQuery = db.from('invoices').select('id,amount,tax_amount,created_by,created_at,status').gte('created_at', start).lte('created_at', end + 'T23:59:59.999Z');
  if (!isSalesManager(ctx)) {
    targetQuery = targetQuery.eq('employee_id', ctx.employeeId!);
    quoteQuery = quoteQuery.eq('created_by', ctx.employeeId!);
    invoiceQuery = invoiceQuery.eq('created_by', ctx.employeeId!);
  }
  const [targets, quotations, invoices] = await Promise.all([targetQuery, quoteQuery, invoiceQuery]);
  if (targets.error || quotations.error || invoices.error) return NextResponse.json({ error: 'Unable to load sales performance data.' }, { status: 500 });
  const validInvoices = (invoices.data ?? []).filter(i=>i.status!=='Cancelled');
  const actualRevenue = validInvoices.reduce((sum,i)=>sum+Number(i.amount||0)+Number(i.tax_amount||0),0);
  const actualDeals = validInvoices.length;
  const achievements = (targets.data ?? []).map(target => {
    const employeeInvoices = validInvoices.filter(i=>i.created_by===target.employee_id);
    const revenue = employeeInvoices.reduce((sum,i)=>sum+Number(i.amount||0)+Number(i.tax_amount||0),0);
    const deals = employeeInvoices.length;
    return { ...target, actual_revenue: revenue, actual_deals: deals, revenue_percent: Number(target.target_revenue)>0 ? Math.round(revenue/Number(target.target_revenue)*100) : 0, deals_percent: Number(target.target_deals)>0 ? Math.round(deals/Number(target.target_deals)*100) : 0 };
  });
  return NextResponse.json({ targets: targets.data ?? [], achievements, quotations: quotations.data ?? [], actualRevenue, actualDeals });
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!authorized(ctx)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (ctx.department !== 'Sales' && !ctx.isAdmin) return NextResponse.json({ error: 'Sales access required.' }, { status: 403 });
  const db = getSupabaseAdmin();
  if (!db) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  if (body.action === 'target') {
    if (!isSalesManager(ctx)) return NextResponse.json({ error: 'Only Sales leads or Super Admin can set targets.' }, { status: 403 });
    const employeeId = String(body.employeeId || '');
    const periodStart = String(body.periodStart || '');
    const periodEnd = String(body.periodEnd || '');
    const revenue = Number(body.targetRevenue || 0);
    const deals = Number(body.targetDeals || 0);
    if (!employeeId || !/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd) || periodEnd < periodStart || !Number.isFinite(revenue) || revenue < 0 || !Number.isInteger(deals) || deals < 0) return NextResponse.json({ error: 'Valid employee, period and non-negative targets are required.' }, { status: 400 });
    const { data, error } = await db.from('sales_targets').upsert({ employee_id: employeeId, period_start: periodStart, period_end: periodEnd, target_revenue: revenue, target_deals: deals, currency: body.currency || 'AED', notes: body.notes || null, created_by: ctx.employeeId }, { onConflict: 'employee_id,period_start,period_end' }).select('*').single();
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ data });
  }
  if (body.action === 'quotation') {
    const clientName = String(body.clientName || '').trim();
    const items = Array.isArray(body.items) ? body.items as Array<{description?:string;quantity?:number;unitPrice?:number;taxRate?:number}> : [];
    if (!clientName || items.length === 0 || items.length > 100) return NextResponse.json({ error: 'Client name and at least one quotation item are required.' }, { status: 400 });
    const normalized = items.map(item => {
      const quantity = Number(item.quantity ?? 1), unitPrice = Number(item.unitPrice ?? 0), taxRate = Number(item.taxRate ?? 0);
      if (!String(item.description || '').trim() || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) throw new Error('Each item needs a description, positive quantity, non-negative price and tax rate from 0 to 100.');
      const base = quantity * unitPrice;
      return { description: String(item.description).trim(), quantity, unit_price: unitPrice, tax_rate: taxRate, line_total: base * (1 + taxRate / 100) };
    });
    let subtotal = 0, taxAmount = 0;
    normalized.forEach(item => { const base=item.quantity*item.unit_price; subtotal+=base; taxAmount+=base*item.tax_rate/100; });
    const { data: quote, error } = await db.from('quotations').insert({
      quotation_number: 'QT-' + Date.now(), lead_id: body.leadId || null, client_name: clientName,
      client_email: body.clientEmail || null, client_phone: body.clientPhone || null,
      currency: body.currency || 'AED', subtotal, tax_amount: taxAmount, total_amount: subtotal+taxAmount,
      status: 'PendingApproval', valid_until: body.validUntil || null, terms: body.terms || null, notes: body.notes || null, created_by: ctx.employeeId,
    }).select('*').single();
    if (error || !quote) return NextResponse.json({ error: error?.message || 'Unable to create quotation.' }, { status: 400 });
    const { error: itemError } = await db.from('quotation_items').insert(normalized.map((item, index)=>({ quotation_id: quote.id, ...item, sort_order: index })));
    if (itemError) { await db.from('quotations').delete().eq('id', quote.id); return NextResponse.json({ error: 'Unable to save quotation items.' }, { status: 500 }); }
    return NextResponse.json({ data: { ...quote, quotation_items: normalized } }, { status: 201 });
  }
  return NextResponse.json({ error: 'Unknown sales action.' }, { status: 400 });
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!authorized(ctx)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (ctx.department !== 'Sales' && !ctx.isAdmin) return NextResponse.json({ error: 'Sales access required.' }, { status: 403 });
  const db = getSupabaseAdmin();
  if (!db) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: { id?: string; action?: string; reason?: string; dueDate?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  if (!body.id) return NextResponse.json({ error: 'Quotation id is required.' }, { status: 400 });
  const { data: quote, error: findError } = await db.from('quotations').select('*').eq('id', body.id).maybeSingle();
  if (findError || !quote) return NextResponse.json({ error: 'Quotation not found.' }, { status: 404 });
  if (!isSalesManager(ctx) && quote.created_by !== ctx.employeeId) return NextResponse.json({ error: 'You can only access quotations you created.' }, { status: 403 });
  if (body.action === 'approve' || body.action === 'reject') {
    if (!isSalesManager(ctx)) return NextResponse.json({ error: 'Only Sales leads or Super Admin can approve quotations.' }, { status: 403 });
    if (quote.status !== 'PendingApproval') return NextResponse.json({ error: 'Only pending quotations can be approved or rejected.' }, { status: 409 });
    const status = body.action === 'approve' ? 'Approved' : 'Rejected';
    const { data, error } = await db.from('quotations').update({ status, approved_by: ctx.employeeId, approved_at: new Date().toISOString(), rejection_reason: status === 'Rejected' ? (body.reason || 'Rejected by approver') : null, updated_at: new Date().toISOString() }).eq('id', quote.id).select('*').single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ data });
  }
  if (body.action === 'convert') {
    if (quote.status !== 'Approved') return NextResponse.json({ error: 'Only approved quotations can become invoices.' }, { status: 409 });
    if (!body.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(body.dueDate)) return NextResponse.json({ error: 'A valid invoice due date is required.' }, { status: 400 });
    const { data: existing } = await db.from('invoices').select('*').eq('quotation_id', quote.id).maybeSingle();
    let invoice = existing;
    if (!invoice) {
      const { data, error } = await db.from('invoices').insert({
        quotation_id: quote.id, client_name: quote.client_name, amount: quote.subtotal, tax_amount: quote.tax_amount,
        due_date: body.dueDate, status: 'Draft', lead_id: quote.lead_id, created_by: ctx.employeeId,
      }).select('*').single();
      if (error || !data) return NextResponse.json({ error: error?.message || 'Unable to create invoice.' }, { status: 500 });
      invoice = data;
    }
    const { data, error } = await db.from('quotations').update({ status: 'Converted', converted_invoice_id: invoice.id, updated_at: new Date().toISOString() }).eq('id', quote.id).select('*').single();
    if (error) return NextResponse.json({ error: 'Invoice created but quotation status update failed. Retry conversion; duplicate invoices are prevented.' }, { status: 500 });
    return NextResponse.json({ quotation: data, invoice }, { status: 201 });
  }
  return NextResponse.json({ error: 'Unknown quotation action.' }, { status: 400 });
}
