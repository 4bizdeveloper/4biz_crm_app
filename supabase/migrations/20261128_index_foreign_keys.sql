-- Add covering indexes for foreign keys reported by the Supabase performance advisor.
CREATE INDEX IF NOT EXISTS idx_customer_accounts_created_by ON public.customer_accounts(created_by);
CREATE INDEX IF NOT EXISTS idx_customer_activity_created_by_employee ON public.customer_activity(created_by_employee_id);
CREATE INDEX IF NOT EXISTS idx_customer_activity_project ON public.customer_activity(project_id);
CREATE INDEX IF NOT EXISTS idx_customer_messages_project ON public.customer_messages(project_id);
CREATE INDEX IF NOT EXISTS idx_customer_messages_sender_employee ON public.customer_messages(sender_employee_id);
CREATE INDEX IF NOT EXISTS idx_lead_merges_merged_by ON public.lead_merges(merged_by);
CREATE INDEX IF NOT EXISTS idx_leads_archived_by ON public.leads(archived_by);
CREATE INDEX IF NOT EXISTS idx_marketing_campaigns_created_by ON public.marketing_campaigns(created_by);
CREATE INDEX IF NOT EXISTS idx_message_templates_created_by ON public.message_templates(created_by);
CREATE INDEX IF NOT EXISTS idx_outbound_messages_created_by ON public.outbound_messages(created_by);
CREATE INDEX IF NOT EXISTS idx_outbound_messages_template ON public.outbound_messages(template_id);
CREATE INDEX IF NOT EXISTS idx_quotations_approved_by ON public.quotations(approved_by);
CREATE INDEX IF NOT EXISTS idx_quotations_converted_invoice ON public.quotations(converted_invoice_id);
CREATE INDEX IF NOT EXISTS idx_quotations_created_by ON public.quotations(created_by);
CREATE INDEX IF NOT EXISTS idx_sales_targets_created_by ON public.sales_targets(created_by);

-- Remove two duplicate lead-assignment indexes; retain the canonical assigned_* indexes.
DROP INDEX IF EXISTS public.idx_leads_marketing_assignment;
DROP INDEX IF EXISTS public.idx_leads_sales_assignment;
