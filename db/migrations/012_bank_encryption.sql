-- Bank account numbers are stored encrypted (AES-256-GCM, BANK_ENC_KEY). Legacy plaintext rows are converted by
-- `pnpm encrypt-bank-data` (needs the key), which then blanks the plaintext columns.
ALTER TABLE bank_accounts ADD COLUMN account_number_enc text, ADD COLUMN account_last4 text, ADD COLUMN account_fingerprint text;
ALTER TABLE bank_accounts ALTER COLUMN account_number DROP NOT NULL;
ALTER TABLE bank_accounts DROP CONSTRAINT bank_accounts_user_id_bank_code_account_number_key;
CREATE UNIQUE INDEX bank_accounts_legacy_uidx ON bank_accounts (user_id, bank_code, account_number) WHERE account_number IS NOT NULL;
CREATE UNIQUE INDEX bank_accounts_fp_uidx ON bank_accounts (user_id, account_fingerprint) WHERE account_fingerprint IS NOT NULL;
UPDATE bank_accounts SET account_last4 = right(account_number, 4) WHERE account_last4 IS NULL;

ALTER TABLE payouts ADD COLUMN account_number_enc text;
ALTER TABLE payouts ALTER COLUMN account_number DROP NOT NULL;
