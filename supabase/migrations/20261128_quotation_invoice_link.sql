-- Link generated invoices back to the approved quotation and prevent duplicate conversions.
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS quotation_id uuid REFERENCES public.quotations(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_quotation_unique
  ON public.invoices(quotation_id) WHERE quotation_id IS NOT NULL;
