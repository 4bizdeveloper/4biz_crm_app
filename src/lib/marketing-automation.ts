import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

type QualifiedLead = { id: string; name?: string | null; company?: string | null; email?: string | null; phone?: string | null; marketing_consent?: boolean };
function fill(text: string, lead: QualifiedLead) {
  return text.replace(/{{\s*(name|company|email|phone)\s*}}/gi, (_, key: string) => String(lead[key.toLowerCase() as keyof QualifiedLead] || ''));
}

export async function triggerQualifiedLeadMessages(lead: QualifiedLead, employeeId: string | null) {
  const db = getSupabaseAdmin();
  if (!lead.marketing_consent) return;
  const [templatesResult, campaignsResult] = await Promise.all([
    db.from('message_templates').select('id,name,channel,subject,body').eq('is_active', true).eq('trigger_event', 'lead_qualified'),
    db.from('marketing_campaigns').select('id,channel').eq('status', 'Active').order('created_at', { ascending: false }),
  ]);
  if (templatesResult.error || campaignsResult.error) return;
  const templates = templatesResult.data ?? [];
  const campaigns = campaignsResult.data ?? [];
  for (const template of templates) {
    const campaign = campaigns.find(c => c.channel === 'multi' || c.channel === template.channel);
    if (!campaign) continue;
    await db.from('marketing_campaign_leads').upsert({ campaign_id: campaign.id, lead_id: lead.id }, { onConflict: 'campaign_id,lead_id', ignoreDuplicates: true });
    const recipient = template.channel === 'email' ? String(lead.email || '') : String(lead.phone || '');
    if (!recipient) continue;
    const dedupeKey = 'qualified:' + lead.id + ':' + template.id;
    const body = fill(String(template.body || ''), lead);
    const { data: queued, error: queueError } = await db.from('outbound_messages').insert({
      lead_id: lead.id, campaign_id: campaign.id, template_id: template.id, channel: template.channel,
      recipient, subject: template.channel === 'email' ? fill(String(template.subject || template.name), lead) : null,
      body, status: 'queued', provider: template.channel === 'email' ? 'resend' : 'meta_whatsapp',
      dedupe_key: dedupeKey, created_by: employeeId,
    }).select('id').single();
    if (queueError || !queued) continue;
    try {
      let providerId = '';
      if (template.channel === 'email') {
        const key = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM_EMAIL;
        if (!key || !from) throw new Error('Email provider is not configured.');
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [recipient], subject: fill(String(template.subject || template.name), lead), html: body.replace(/\n/g, '<br/>') }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(String(result.message || 'Email provider rejected the message.'));
        providerId = String(result.id || '');
      } else {
        const token = process.env.META_WHATSAPP_TOKEN, phoneId = process.env.META_WHATSAPP_PHONE_NUMBER_ID;
        if (!token || !phoneId) throw new Error('WhatsApp provider is not configured.');
        if (!/^[a-z0-9_]+$/.test(template.name)) throw new Error('WhatsApp template name must match an approved Meta template name.');
        const response = await fetch('https://graph.facebook.com/v22.0/' + encodeURIComponent(phoneId) + '/messages', {
          method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ messaging_product: 'whatsapp', to: recipient.replace(/[^0-9]/g, ''), type: 'template', template: {
            name: template.name, language: { code: process.env.META_WHATSAPP_TEMPLATE_LANGUAGE || 'en' },
            components: [{ type: 'body', parameters: [
              { type: 'text', text: String(lead.name || 'Customer') },
              { type: 'text', text: String(lead.company || '') },
              { type: 'text', text: String(lead.email || '') },
            ] }],
          } }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(String(result.error?.message || 'WhatsApp provider rejected the message.'));
        providerId = String(result.messages?.[0]?.id || '');
      }
      await db.from('outbound_messages').update({ status: 'sent', provider_message_id: providerId, sent_at: new Date().toISOString() }).eq('id', queued.id);
    } catch (error) {
      await db.from('outbound_messages').update({ status: 'failed', error_message: error instanceof Error ? error.message : 'Provider send failed.' }).eq('id', queued.id);
    }
  }
}
