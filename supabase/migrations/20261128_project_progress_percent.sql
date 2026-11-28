-- Customer-facing project completion percentage, additive to existing project records.
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS progress_percent integer NOT NULL DEFAULT 0
  CHECK (progress_percent >= 0 AND progress_percent <= 100);
