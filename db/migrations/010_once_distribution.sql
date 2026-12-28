ALTER TABLE public.tracks
  ADD COLUMN IF NOT EXISTS songwriters jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.once_release_submissions (
  release_id uuid PRIMARY KEY REFERENCES public.releases(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','processing','submitted','failed','unknown')),
  external_release_id text,
  error_code text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS once_release_submissions_state_idx ON public.once_release_submissions (state, requested_at);
