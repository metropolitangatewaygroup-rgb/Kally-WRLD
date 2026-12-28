-- Store in-app purchases (Apple/Google via RevenueCat webhook). Money never moves in-app without a server-side event.
CREATE TABLE iap_products (
  product_id text PRIMARY KEY,                       -- store product id, identical in App Store Connect / Play Console / RevenueCat
  kind text NOT NULL CHECK (kind IN ('kc_pack','membership')),
  kc_qty integer CHECK (kc_qty IS NULL OR kc_qty > 0),
  period text CHECK (period IS NULL OR period IN ('monthly','annual')),
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind='kc_pack' AND kc_qty IS NOT NULL AND period IS NULL) OR (kind='membership' AND period IS NOT NULL AND kc_qty IS NULL))
);
CREATE TABLE iap_events (
  event_id text PRIMARY KEY,                         -- provider event id: retries are no-ops
  user_id uuid REFERENCES users(id),
  type text NOT NULL,
  product_id text,
  store text,
  environment text,
  transaction_id text,
  price numeric, currency text,
  outcome text NOT NULL CHECK (outcome IN ('applied','ignored','needs_review')),
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX iap_events_review_idx ON iap_events (created_at DESC) WHERE outcome='needs_review';
ALTER TABLE memberships ALTER COLUMN payment_id DROP NOT NULL;
ALTER TABLE memberships ADD COLUMN source text NOT NULL DEFAULT 'paystack' CHECK (source IN ('paystack','apple','google')),
  ADD COLUMN store_txn_id text;
CREATE UNIQUE INDEX memberships_store_txn_uidx ON memberships (store_txn_id) WHERE store_txn_id IS NOT NULL;
INSERT INTO settings (key, value) VALUES ('iap_enabled', 'false') ON CONFLICT (key) DO NOTHING;
