ALTER TABLE payments
  ADD COLUMN original_amount_kobo bigint NOT NULL DEFAULT 0,
  ADD COLUMN discount_kobo bigint NOT NULL DEFAULT 0,
  ADD COLUMN discount_code_id uuid;

UPDATE payments SET original_amount_kobo=amount_kobo WHERE original_amount_kobo=0;

CREATE TABLE discount_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(12) NOT NULL UNIQUE CHECK (code ~ '^KALLY-[0-9]{6}$'),
  percent_off integer NOT NULL CHECK (percent_off BETWEEN 1 AND 90),
  created_by uuid NOT NULL REFERENCES users(id),
  reserved_payment_id uuid UNIQUE REFERENCES payments(id),
  redeemed_payment_id uuid UNIQUE REFERENCES payments(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  redeemed_at timestamptz,
  disabled_at timestamptz,
  CHECK (redeemed_payment_id IS NULL OR redeemed_at IS NOT NULL),
  CHECK (reserved_payment_id IS NULL OR redeemed_payment_id IS NULL)
);
ALTER TABLE payments ADD CONSTRAINT payments_discount_code_fk FOREIGN KEY (discount_code_id) REFERENCES discount_codes(id);
CREATE INDEX discount_codes_active_idx ON discount_codes (created_at DESC) WHERE redeemed_at IS NULL AND disabled_at IS NULL;

CREATE TABLE referral_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  code varchar(14) NOT NULL UNIQUE CHECK (code ~ '^KALLY-[ALS]-[0-9]{6}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE referral_attributions (
  referred_user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  referrer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referral_code_id uuid NOT NULL REFERENCES referral_codes(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  converted_at timestamptz,
  CHECK (referred_user_id <> referrer_id)
);
CREATE INDEX referral_attributions_referrer_idx ON referral_attributions (referrer_id, created_at DESC);
