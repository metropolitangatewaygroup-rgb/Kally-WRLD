CREATE TABLE IF NOT EXISTS public.platform_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_key text NOT NULL CHECK (provider_key ~ '^[a-z][a-z0-9_-]{1,63}$'),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  environment text NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox','production')),
  status text NOT NULL DEFAULT 'not_connected' CHECK (status IN ('not_connected','pending','connected','degraded','error','disabled','revoked')),
  enabled boolean NOT NULL DEFAULT false,
  credentials_ciphertext text,
  credentials_iv text,
  credentials_auth_tag text,
  credential_fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(credential_fields)='array'),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings)='object'),
  last_checked_at timestamptz,
  last_error_code text,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((credentials_ciphertext IS NULL AND credentials_iv IS NULL AND credentials_auth_tag IS NULL) OR (credentials_ciphertext IS NOT NULL AND credentials_iv IS NOT NULL AND credentials_auth_tag IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS platform_integrations_status_idx ON public.platform_integrations (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS platform_integrations_provider_idx ON public.platform_integrations (provider_key, environment);
CREATE TABLE IF NOT EXISTS public.connector_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id uuid NOT NULL,
  operation text NOT NULL CHECK (length(operation) BETWEEN 1 AND 80),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  idempotency_key text,
  request_summary jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(request_summary)='object'),
  result_summary jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(result_summary)='object'),
  error_code text,
  created_by uuid,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connector_runs_integration_created_idx ON public.connector_runs (integration_id, created_at DESC);
CREATE INDEX IF NOT EXISTS connector_runs_status_created_idx ON public.connector_runs (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS connector_runs_idempotency_idx ON public.connector_runs (integration_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.integration_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid,
  integration_id uuid,
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 100),
  target text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata)='object'),
  ip inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integration_audit_log_created_idx ON public.integration_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS integration_audit_log_integration_idx ON public.integration_audit_log (integration_id, created_at DESC);
