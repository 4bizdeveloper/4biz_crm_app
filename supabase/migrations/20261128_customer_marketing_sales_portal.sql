-- 4Biz CRM: customer portal, marketing automation and sales workflow foundation.
-- Additive migration: preserves existing CRM records and legacy routes.
-- Access to these new tables is server-only through the service role; no browser role grants.

CREATE TABLE IF NOT EXISTS public.customer_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  customer_name text NOT NULL,
  password_hash text NOT NULL,
  password_salt text NOT NULL,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.customer_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_account_id uuid NOT NULL REFERENCES public.customer_accounts(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  activity_type text NOT NULL,
  title text NOT NULL,
  description text,
  visible_to_customer boolean NOT NULL DEFAULT true,
  created_by_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.customer_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_account_id uuid NOT NULL REFERENCES public.customer_accounts(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  sender_type text NOT NULL CHECK (sender_type IN ('customer','employee','system')),
  sender_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  message text NOT NULL CHECK (length(trim(message)) > 0),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.marketing_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  channel text NOT NULL DEFAULT 'multi' CHECK (channel IN ('email','whatsapp','paid_ads','organic','multi')),
  platform text,
  source text,
  objective text,
  budget numeric(14,2) NOT NULL DEFAULT 0 CHECK (budget >= 0),
  spend numeric(14,2) NOT NULL DEFAULT 0 CHECK (spend >= 0),
  currency text NOT NULL DEFAULT 'AED',
  start_date date,
  end_date date,
  status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Scheduled','Active','Paused','Completed','Archived')),
  external_campaign_id text,
  external_account_id text,
  notes text,
  created_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS public.marketing_campaign_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.marketing_campaigns(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, lead_id)
);

CREATE TABLE IF NOT EXISTS public.message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email','whatsapp')),
  trigger_event text NOT NULL DEFAULT 'manual',
  subject text,
  body text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.outbound_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  campaign_id uuid REFERENCES public.marketing_campaigns(id) ON DELETE SET NULL,
  template_id uuid REFERENCES public.message_templates(id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('email','whatsapp')),
  recipient text NOT NULL,
  subject text,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','delivered','failed','cancelled')),
  provider text,
  provider_message_id text,
  dedupe_key text NOT NULL UNIQUE,
  error_message text,
  created_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sales_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  period_end date NOT NULL,
  target_revenue numeric(14,2) NOT NULL DEFAULT 0 CHECK (target_revenue >= 0),
  target_deals integer NOT NULL DEFAULT 0 CHECK (target_deals >= 0),
  currency text NOT NULL DEFAULT 'AED',
  notes text,
  created_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, period_start, period_end),
  CHECK (period_end >= period_start)
);

CREATE TABLE IF NOT EXISTS public.quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_number text NOT NULL UNIQUE,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  client_name text NOT NULL,
  client_email text,
  client_phone text,
  currency text NOT NULL DEFAULT 'AED',
  subtotal numeric(14,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  tax_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','PendingApproval','Approved','Rejected','Converted','Expired')),
  valid_until date,
  terms text,
  notes text,
  created_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  approved_at timestamptz,
  rejection_reason text,
  sent_at timestamptz,
  converted_invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.quotation_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id uuid NOT NULL REFERENCES public.quotations(id) ON DELETE CASCADE,
  description text NOT NULL,
  quantity numeric(12,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  tax_rate numeric(7,4) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0),
  line_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
  sort_order integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_customer_accounts_project ON public.customer_accounts(project_id);
CREATE INDEX IF NOT EXISTS idx_customer_accounts_lead ON public.customer_accounts(lead_id);
CREATE INDEX IF NOT EXISTS idx_customer_activity_account_date ON public.customer_activity(customer_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_messages_account_date ON public.customer_messages(customer_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketing_campaigns_status_dates ON public.marketing_campaigns(status, start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_marketing_campaign_leads_lead ON public.marketing_campaign_leads(lead_id);
CREATE INDEX IF NOT EXISTS idx_outbound_messages_campaign_date ON public.outbound_messages(campaign_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outbound_messages_lead_date ON public.outbound_messages(lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_targets_employee_period ON public.sales_targets(employee_id, period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_quotations_status_date ON public.quotations(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotations_lead ON public.quotations(lead_id);
CREATE INDEX IF NOT EXISTS idx_quotation_items_quotation ON public.quotation_items(quotation_id);

-- New feature tables are accessed only by authenticated server routes using service_role.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'customer_accounts','customer_activity','customer_messages',
    'marketing_campaigns','marketing_campaign_leads','message_templates',
    'outbound_messages','sales_targets','quotations','quotation_items'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;
