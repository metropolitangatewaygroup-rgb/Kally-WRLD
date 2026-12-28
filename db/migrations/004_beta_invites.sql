CREATE TABLE IF NOT EXISTS beta_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '90 days',
  redeemed_at timestamptz
);

CREATE INDEX IF NOT EXISTS beta_invites_redeemed_idx ON beta_invites (redeemed_at, created_at);
