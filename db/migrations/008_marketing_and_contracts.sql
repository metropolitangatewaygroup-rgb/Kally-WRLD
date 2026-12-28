CREATE TABLE marketing_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  subscribed boolean NOT NULL DEFAULT false,
  consented_at timestamptz,
  consent_version text,
  unsubscribed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((subscribed AND consented_at IS NOT NULL AND consent_version IS NOT NULL) OR NOT subscribed)
);

CREATE TABLE marketing_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES users(id),
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sending','sent','partial','failed')),
  recipient_count integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE TABLE marketing_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed')),
  resend_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, user_id)
);
CREATE INDEX marketing_deliveries_pending_idx ON marketing_deliveries (campaign_id, status);

CREATE TABLE contract_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES users(id),
  object_key text NOT NULL UNIQUE,
  filename text NOT NULL,
  size bigint NOT NULL CHECK (size > 0 AND size <= 20971520),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','complete')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contract_documents_owner_idx ON contract_documents (owner_id, created_at DESC);
