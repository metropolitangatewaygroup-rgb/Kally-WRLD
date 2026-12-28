ALTER TABLE payments ADD COLUMN checkout_url text;
ALTER TABLE payments ADD COLUMN checkout_reserving boolean NOT NULL DEFAULT false;
