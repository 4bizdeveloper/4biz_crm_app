-- Explicit opt-in gate for outbound marketing. Existing leads default to no consent.
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS marketing_consent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS marketing_consent_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_leads_marketing_consent ON public.leads(marketing_consent) WHERE marketing_consent = true;
