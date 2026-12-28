CREATE TABLE IF NOT EXISTS artist_dsp_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  artist_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('spotify','apple_music','youtube_music','deezer','tidal','amazon_music','boomplay','audiomack','shazam')),
  profile_url text NOT NULL CHECK (profile_url ~ '^https://'),
  profile_name text NOT NULL CHECK (length(profile_name) BETWEEN 1 AND 160),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (artist_id, provider)
);
