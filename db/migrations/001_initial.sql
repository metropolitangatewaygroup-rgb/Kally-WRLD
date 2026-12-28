-- Kally Wrld V1 application schema. User identity is managed by Kally; files live in Cloudflare R2.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  price_kobo bigint NOT NULL CHECK (price_kobo >= 0),
  entitlements jsonb NOT NULL DEFAULT '{}'::jsonb,
  popular boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username varchar(20) NOT NULL UNIQUE,
  email text NOT NULL,
  display_name text,
  role text NOT NULL CHECK (role IN ('artist','label','staff','admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  onboarded boolean NOT NULL DEFAULT false,
  plan_id uuid REFERENCES plans(id),
  plan_expires_at timestamptz,
  credits integer NOT NULL DEFAULT 0 CHECK (credits >= 0),
  bio text,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE INDEX users_email_idx ON users (lower(email));

CREATE TABLE stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('audio','artwork')),
  key text NOT NULL UNIQUE,
  size bigint NOT NULL CHECK (size > 0),
  content_type text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','complete')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  type text NOT NULL CHECK (type IN ('single','ep','album')),
  title text NOT NULL,
  version text,
  primary_artists jsonb NOT NULL DEFAULT '[]'::jsonb,
  featured_artists jsonb NOT NULL DEFAULT '[]'::jsonb,
  genre text,
  subgenre text,
  language text,
  label_name text,
  release_date date,
  original_release_date date,
  explicit boolean NOT NULL DEFAULT false,
  upc text,
  p_line text,
  c_line text,
  territories jsonb NOT NULL DEFAULT '["worldwide"]'::jsonb,
  artwork_file_id uuid REFERENCES files(id),
  plan_id uuid REFERENCES plans(id),
  rights_accepted boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','needs_changes','approved','distributing','live','rejected','takedown_requested','taken_down')),
  paid_via text CHECK (paid_via IN ('payment','credit')),
  payment_id uuid,
  claimed_by uuid REFERENCES users(id),
  staff_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz
);
CREATE INDEX releases_owner_idx ON releases (owner_id, created_at DESC);
CREATE INDEX releases_queue_idx ON releases (status, submitted_at) WHERE status IN ('in_review','takedown_requested');
CREATE UNIQUE INDEX releases_upc_uidx ON releases (upc) WHERE upc IS NOT NULL;

CREATE TABLE tracks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  title text NOT NULL,
  isrc text,
  explicit boolean NOT NULL DEFAULT false,
  lyrics text,
  instrumental boolean NOT NULL DEFAULT false,
  preview_start integer NOT NULL DEFAULT 0 CHECK (preview_start >= 0),
  contributors jsonb NOT NULL DEFAULT '[]'::jsonb,
  audio_file_id uuid REFERENCES files(id)
);
CREATE INDEX tracks_release_idx ON tracks (release_id, position);
CREATE UNIQUE INDEX tracks_isrc_uidx ON tracks (isrc) WHERE isrc IS NOT NULL;
CREATE UNIQUE INDEX tracks_audio_uidx ON tracks (audio_file_id) WHERE audio_file_id IS NOT NULL;

CREATE TABLE splits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  track_id uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  holder_user_id uuid REFERENCES users(id),
  invitee_email text,
  bps integer NOT NULL CHECK (bps BETWEEN 1 AND 10000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (holder_user_id IS NOT NULL OR invitee_email IS NOT NULL)
);
CREATE INDEX splits_track_idx ON splits (track_id);
CREATE INDEX splits_holder_idx ON splits (holder_user_id);
CREATE INDEX splits_invitee_idx ON splits (lower(invitee_email)) WHERE invitee_email IS NOT NULL;

CREATE TABLE release_stores (
  release_id uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES stores(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','live','failed')),
  url text,
  delivered_at timestamptz,
  reason text,
  PRIMARY KEY (release_id, store_id)
);

CREATE TABLE release_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id),
  kind text NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX release_events_idx ON release_events (release_id, created_at DESC);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  reference text NOT NULL UNIQUE,
  purpose text NOT NULL CHECK (purpose IN ('release','plan')),
  release_id uuid REFERENCES releases(id),
  plan_id uuid NOT NULL REFERENCES plans(id),
  amount_kobo bigint NOT NULL CHECK (amount_kobo > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed')),
  paystack_id text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_user_idx ON payments (user_id, created_at DESC);

CREATE TABLE statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  filename text NOT NULL,
  content_hash text NOT NULL UNIQUE,
  period text NOT NULL,
  status text NOT NULL DEFAULT 'committed' CHECK (status IN ('committed','reversed')),
  row_count integer NOT NULL DEFAULT 0,
  matched_count integer NOT NULL DEFAULT 0,
  total_cents bigint NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  fx_kobo_per_usd bigint NOT NULL CHECK (fx_kobo_per_usd > 0),
  amount_kobo bigint NOT NULL CHECK (amount_kobo > 0),
  bank_code text NOT NULL,
  bank_name text NOT NULL,
  account_number text NOT NULL,
  account_name text NOT NULL,
  account_last4 text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','paid','rejected')),
  reference text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES users(id)
);
CREATE INDEX payouts_user_idx ON payouts (user_id, created_at DESC);
CREATE INDEX payouts_status_idx ON payouts (status, created_at);

-- Append-only ledger: corrections are new rows.
CREATE TABLE ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  release_id uuid REFERENCES releases(id),
  track_id uuid REFERENCES tracks(id),
  statement_id uuid REFERENCES statements(id),
  payout_id uuid REFERENCES payouts(id),
  kind text NOT NULL CHECK (kind IN ('earning','payout_hold','payout_reversal','adjustment','reversal')),
  amount_cents bigint NOT NULL CHECK (amount_cents <> 0),
  store text,
  territory text,
  period text,
  memo text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_user_idx ON ledger (user_id, created_at DESC, id);
CREATE INDEX ledger_statement_idx ON ledger (statement_id) WHERE statement_id IS NOT NULL;
CREATE UNIQUE INDEX ledger_payout_hold_uidx ON ledger (payout_id) WHERE kind = 'payout_hold';
CREATE UNIQUE INDEX ledger_payout_reversal_uidx ON ledger (payout_id) WHERE kind = 'payout_reversal';
CREATE OR REPLACE FUNCTION prevent_ledger_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ledger is append-only'; END; $$;
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();
CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON ledger FOR EACH STATEMENT EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TABLE fx_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usd_to_ngn_kobo bigint NOT NULL CHECK (usd_to_ngn_kobo > 0),
  effective_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES users(id)
);

CREATE TABLE bank_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  bank_code text NOT NULL,
  bank_name text NOT NULL,
  account_number text NOT NULL,
  account_name text NOT NULL,
  verified boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, bank_code, account_number)
);

CREATE TABLE roster (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label_id uuid NOT NULL REFERENCES users(id),
  artist_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (label_id, artist_id),
  CHECK (label_id <> artist_id)
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  title text NOT NULL,
  body text NOT NULL,
  resource_id uuid,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id),
  contact_email text,
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id IS NOT NULL OR contact_email IS NOT NULL)
);
CREATE TABLE ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id uuid REFERENCES users(id),
  author_label text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  action text NOT NULL,
  target text NOT NULL DEFAULT '',
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_idx ON audit_log (created_at DESC);

CREATE TABLE settings (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);

-- Seed data: catalogue and settings only. No users, releases, ledger rows or rates.
-- Membership entitlements (3 credits / 365 days) are a placeholder. Edit them in Admin > Plans before launch.
INSERT INTO plans (name, price_kobo, entitlements, popular, sort) VALUES
  ('Single', 250000, '{"release_type":"single","tracks_max":3}', false, 1),
  ('EP', 700000, '{"release_type":"ep","tracks_max":6}', false, 2),
  ('Album', 1500000, '{"release_type":"album","tracks_min":7}', false, 3),
  ('Yearly Membership', 2000000, '{"membership_days":365,"release_credits":3}', true, 4);
INSERT INTO stores (name) VALUES ('Spotify'), ('Apple Music'), ('Audiomack'), ('Boomplay'), ('YouTube Music'), ('Deezer'), ('Tidal'), ('Amazon Music'), ('Shazam');
INSERT INTO settings (key, value) VALUES ('lead_time_days','7'), ('maintenance','false'), ('max_audio_mb','200'), ('min_payout_cents','500');
