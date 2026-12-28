CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  account_type text CHECK (account_type IN ('artist', 'label')),
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO workspaces (owner_id, name, account_type)
SELECT id, COALESCE(NULLIF(trim(display_name), ''), username), role
FROM users
WHERE role IN ('artist', 'label') AND onboarded = true
ON CONFLICT (owner_id) DO NOTHING;
