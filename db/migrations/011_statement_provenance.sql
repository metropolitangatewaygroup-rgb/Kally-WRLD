ALTER TABLE public.statements
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT 'production',
  ADD COLUMN IF NOT EXISTS source_report_key text;

ALTER TABLE public.statements
  ADD CONSTRAINT statements_environment_check
  CHECK (environment IN ('production', 'sandbox'));

CREATE INDEX IF NOT EXISTS statements_source_created_idx
  ON public.statements (source, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS statements_source_report_key_uidx
  ON public.statements (source_report_key)
  WHERE source_report_key IS NOT NULL;
