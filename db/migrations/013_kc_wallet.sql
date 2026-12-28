-- Kally Credits (KC): 1 KC = one track. Whole-KC integers. Wallet = lots (balances with optional expiry) + append-only ledger.
CREATE TABLE kc_prices (
  currency text PRIMARY KEY CHECK (currency ~ '^[A-Z]{3}$'),
  kc_minor bigint NOT NULL CHECK (kc_minor > 0),            -- price of 1 KC in the currency's minor unit (kobo, cents)
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO kc_prices (currency, kc_minor) VALUES ('NGN', 300000);

CREATE TABLE membership_prices (
  currency text NOT NULL REFERENCES kc_prices(currency),
  period text NOT NULL CHECK (period IN ('monthly','annual')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  PRIMARY KEY (currency, period)
);
INSERT INTO membership_prices VALUES ('NGN','monthly',299900), ('NGN','annual',2999000);

CREATE TABLE kc_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  source text NOT NULL CHECK (source IN ('purchase','membership','refund','conversion','promo','adjustment')),
  granted integer NOT NULL CHECK (granted > 0),
  remaining integer NOT NULL CHECK (remaining >= 0 AND remaining <= granted),
  expires_at timestamptz,                                   -- NULL = never expires (purchased, converted, refunded)
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kc_lots_user_idx ON kc_lots (user_id, expires_at NULLS LAST) WHERE remaining > 0;

CREATE TABLE kc_operations (                                -- one row per wallet operation; the unique key makes retries and duplicate webhooks no-ops
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idem_key text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL,
  release_id uuid REFERENCES releases(id),
  payment_id uuid REFERENCES payments(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kc_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES kc_operations(id),
  user_id uuid NOT NULL REFERENCES users(id),
  lot_id uuid NOT NULL REFERENCES kc_lots(id),
  delta integer NOT NULL CHECK (delta <> 0),
  reason text NOT NULL CHECK (reason IN ('purchase','membership_grant','spend','refund','royalty_conversion','promo','adjustment','expiry')),
  refund_of uuid REFERENCES kc_ledger(id),                  -- refund rows point at the spend row they reverse
  actor_id uuid REFERENCES users(id),
  memo text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kc_ledger_user_idx ON kc_ledger (user_id, created_at DESC, id);
CREATE UNIQUE INDEX kc_ledger_refund_once_uidx ON kc_ledger (refund_of) WHERE refund_of IS NOT NULL;
CREATE TRIGGER kc_ledger_append_only BEFORE UPDATE OR DELETE ON kc_ledger FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();
CREATE TRIGGER kc_ledger_no_truncate BEFORE TRUNCATE ON kc_ledger FOR EACH STATEMENT EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  period text NOT NULL CHECK (period IN ('monthly','annual')),
  starts_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  payment_id uuid NOT NULL UNIQUE REFERENCES payments(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX memberships_user_idx ON memberships (user_id, expires_at DESC);

ALTER TABLE payments DROP CONSTRAINT payments_purpose_check;
ALTER TABLE payments ADD CONSTRAINT payments_purpose_check CHECK (purpose IN ('release','plan','kc','membership'));
ALTER TABLE payments ALTER COLUMN plan_id DROP NOT NULL;
ALTER TABLE payments ADD COLUMN currency text NOT NULL DEFAULT 'NGN', ADD COLUMN kc_qty integer, ADD COLUMN membership_period text;
-- amount_kobo / original_amount_kobo / discount_kobo hold the currency's minor unit (kobo for NGN).

ALTER TABLE releases DROP CONSTRAINT releases_paid_via_check;
ALTER TABLE releases ADD CONSTRAINT releases_paid_via_check CHECK (paid_via IN ('payment','credit','kc'));
ALTER TABLE releases ADD COLUMN kc_cost integer, ADD COLUMN kc_refunded_at timestamptz;

INSERT INTO settings (key, value) VALUES
  ('billing_mode', '"kc"'), ('kc_grant_monthly', '1'), ('kc_grant_annual', '10'), ('kc_monthly_expiry_days', '90'),
  ('label_discount_tiers', '[{"seats":5,"percent":10},{"seats":10,"percent":15},{"seats":25,"percent":20}]');
