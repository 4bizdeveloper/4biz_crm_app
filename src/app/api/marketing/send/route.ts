import { NextResponse } from 'next/server';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';


function allowed(ctx: Awaited<ReturnType<typeof getAuthContext>>) {
  return ctx.isAdmin || (ctx.department === 'Marketing' && isDepartmentHead(ctx));
}
function fill(text: string, lead: Record<string, unknown>) {
  return text.replace(/{{\s*(name|company|email|phone)\s*}}/gi, (_, key: string) => String(lead[key.toLowerCase()] || ''));
}
async function sendEmail(to: string, subject: string, html: string) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!key || !from) throw new Error('Email provider is not configured (RESEND_API_KEY and RESEND_FROM_EMAIL).');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html: html.replace(/\n/g, '<br/>') }),
  });
  const json = await response.json();
  if (!response.ok) throw new Error(String(json.message || 'Email provider rejected the message.'));
  return String(json.id || '');
}
async function sendWhatsApp(to: string, templateName: string, lead: Record<string, unknown>) {
  const token = process.env.META_WHATSAPP_TOKEN;
  const phoneId = process.env.META_WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) throw new Error('WhatsApp provider is not configured (META_WHATSAPP_TOKEN and META_WHATSAPP_PHONE_NUMBER_ID).');
  if (!/^[a-z0-9_]+$/.test(templateName)) throw new Error('WhatsApp template name must match an approved Meta template name.');
  const components = [{ type: 'body', parameters: [
    { type: 'text', text: String(lead.name || 'Customer') },
    { type: 'text', text: String(lead.company || '') },
    { type: 'text', text: String(lead.email || '') },
  ] }];
  const response = await fetch('https://graph.facebook.com/v22.0/' + encodeURIComponent(phoneId) + '/messages', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: to.replace(/[^0-9]/g, ''), type: 'template', template: { name: templateName, language: { code: process.env.META_WHATSAPP_TEMPLATE_LANGUAGE || 'en' }, components } }),
  });
  const json = await response.json();
  if (!response.ok) throw new Error(String(json.error?.message || 'WhatsApp provider rejected the message.'));
  return String(json.messages?.[0]?.id || '');
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!allowed(ctx)) return NextResponse.json({ error: 'Only Marketing leads or Super Admin can send campaign messages.' }, { status: 403 });
  const db = getSupabaseAdmin();
  if (!db) return NextResponse.json({ error: 'Server-side Supabase service key is required.' }, { status: 503 });
  let body: { campaignId?: string; templateId?: string; leadIds?: string[]; channel?: 'email'|'whatsapp' };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  const { campaignId, templateId, leadIds, channel } = body;
  if (!campaignId || !templateId || !Array.isArray(leadIds) || leadIds.length === 0 || leadIds.length > 500 || !channel) {
    return NextResponse.json({ error: 'Campaign, template, channel and 1–500 selected leads are required.' }, { status: 400 });
  }
  const [{ data: campaign }, { data: template }, { data: leads, error: leadsError }] = await Promise.all([
    db.from('marketing_campaigns').select('id,status').eq('id', campaignId).maybeSingle(),
    db.from('message_templates').select('id,name,channel,subject,body,is_active').eq('id', templateId).maybeSingle(),
    db.from('leads').select('id,name,company,email,phone,status,is_high_conversion_probable,marketing_consent').in('id', leadIds),
  ]);
  if (!campaign || !template || !template.is_active || template.channel !== channel || leadsError) return NextResponse.json({ error: 'Campaign, template or lead selection is invalid.' }, { status: 400 });
  if (campaign.status !== 'Active') return NextResponse.json({ error: 'Campaign must be Active or Scheduled before sending.' }, { status: 400 });
  const selected = leads ?? [];
  if (selected.length) await db.from('marketing_campaign_leads').upsert(selected.map(lead => ({ campaign_id: campaignId, lead_id: lead.id })), { onConflict: 'campaign_id,lead_id', ignoreDuplicates: true });
  const results: Array<{leadId:string;status:string;reason?:string}> = [];
  for (const lead of selected) {
    if (!lead.marketing_consent) { results.push({ leadId: lead.id, status: 'skipped', reason: 'No recorded marketing consent.' }); continue; }
    if (!(lead.is_high_conversion_probable || lead.status === 'Qualified')) { results.push({ leadId: lead.id, status: 'skipped', reason: 'Lead is not qualified.' }); continue; }
    const recipient = channel === 'email' ? String(lead.email || '') : String(lead.phone || '');
    if (!recipient) { results.push({ leadId: lead.id, status: 'skipped', reason: 'Missing recipient contact.' }); continue; }
    const dedupeKey = [campaignId, lead.id, channel, templateId].join(':');
    const bodyText = fill(String(template.body || ''), lead as unknown as Record<string, unknown>);
    const { data: queued, error: queueError } = await db.from('outbound_messages').insert({
      lead_id: lead.id, campaign_id: campaignId, template_id: templateId, channel, recipient,
      subject: channel === 'email' ? fill(String(template.subject || template.name), lead as unknown as Record<string, unknown>) : null,
      body: bodyText, status: 'queued', provider: channel === 'email' ? 'resend' : 'meta_whatsapp',
      dedupe_key: dedupeKey, created_by: ctx.employeeId,
    }).select('id').single();
    if (queueError) { results.push({ leadId: lead.id, status: 'skipped', reason: queueError.code === '23505' ? 'Already sent or queued for this campaign.' : 'Could not queue message.' }); continue; }
    try {
      const providerId = channel === 'email'
        ? await sendEmail(recipient, fill(String(template.subject || template.name), lead as unknown as Record<string, unknown>), bodyText)
        : await sendWhatsApp(recipient, template.name, lead as unknown as Record<string, unknown>);
      await db.from('outbound_messages').update({ status: 'sent', provider_message_id: providerId, sent_at: new Date().toISOString() }).eq('id', queued.id);
      results.push({ leadId: lead.id, status: 'sent' });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Provider send failed.';
      await db.from('outbound_messages').update({ status: 'failed', error_message: reason }).eq('id', queued.id);
      results.push({ leadId: lead.id, status: 'failed', reason });
    }
  }
  return NextResponse.json({ total: selected.length, sent: results.filter(x=>x.status==='sent').length, skipped: results.filter(x=>x.status==='skipped').length, failed: results.filter(x=>x.status==='failed').length, results });
}
