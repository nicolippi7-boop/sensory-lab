CREATE TABLE IF NOT EXISTS public.panelist_provisioning_requests (
  request_id uuid PRIMARY KEY,
  requested_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL,
  first_name text NOT NULL,
  last_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);

ALTER TABLE public.panelist_provisioning_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.panelist_provisioning_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE
ON public.panelist_provisioning_requests
TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_panelist_provisioning_request(
  p_request_id uuid,
  p_requested_by uuid,
  p_username text,
  p_first_name text,
  p_last_name text,
  p_replace_unconsumed boolean DEFAULT false
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.panelist_provisioning_requests%ROWTYPE;
  v_role text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  IF p_request_id IS NULL
     OR p_requested_by IS NULL
     OR p_username IS NULL
     OR p_username !~ '^[a-z0-9]+([.-][a-z0-9]+)*$'
     OR char_length(p_username) > 63
     OR NULLIF(trim(p_first_name), '') IS NULL
     OR char_length(p_first_name) > 80
     OR NULLIF(trim(p_last_name), '') IS NULL
     OR char_length(p_last_name) > 80 THEN
    RAISE EXCEPTION 'Invalid panelist provisioning request';
  END IF;

  SELECT role
  INTO v_role
  FROM public.user_profiles
  WHERE id = p_requested_by;

  IF v_role IS DISTINCT FROM 'organizer' THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.panelist_provisioning_requests (
    request_id, requested_by, username, first_name, last_name
  )
  VALUES (
    p_request_id, p_requested_by, p_username, trim(p_first_name), trim(p_last_name)
  )
  ON CONFLICT (request_id) DO NOTHING;

  SELECT *
  INTO v_request
  FROM public.panelist_provisioning_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_request.requested_by <> p_requested_by
     OR lower(v_request.first_name) <> lower(trim(p_first_name))
     OR lower(v_request.last_name) <> lower(trim(p_last_name)) THEN
    RAISE EXCEPTION 'Provisioning request ID belongs to a different request';
  END IF;

  IF v_request.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Provisioning request has already been consumed';
  END IF;

  IF NOT p_replace_unconsumed THEN
    RETURN v_request.username;
  END IF;

  UPDATE public.panelist_provisioning_requests
  SET username = p_username
  WHERE request_id = p_request_id;

  RETURN p_username;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_panelist_provisioning()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request_id uuid;
  v_request public.panelist_provisioning_requests%ROWTYPE;
  v_organizer_role text;
BEGIN
  IF COALESCE(NEW.raw_user_meta_data ->> 'provisioning_request_id', '')
       !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'User accounts must be created by an authorized Panel Leader'
      USING ERRCODE = '42501';
  END IF;

  v_request_id := (NEW.raw_user_meta_data ->> 'provisioning_request_id')::uuid;

  SELECT *
  INTO v_request
  FROM public.panelist_provisioning_requests
  WHERE request_id = v_request_id
  FOR UPDATE;

  IF NOT FOUND OR v_request.consumed_at IS NOT NULL
     OR NEW.raw_user_meta_data ->> 'username' IS DISTINCT FROM v_request.username
     OR NEW.raw_user_meta_data ->> 'first_name' IS DISTINCT FROM v_request.first_name
     OR NEW.raw_user_meta_data ->> 'last_name' IS DISTINCT FROM v_request.last_name
     OR lower(NEW.email) IS DISTINCT FROM lower(v_request.username || '@panelist.sensory-lab.example.com') THEN
    RAISE EXCEPTION 'User accounts must be created by an authorized Panel Leader'
      USING ERRCODE = '42501';
  END IF;

  SELECT role
  INTO v_organizer_role
  FROM public.user_profiles
  WHERE id = v_request.requested_by;

  IF v_organizer_role IS DISTINCT FROM 'organizer' THEN
    RAISE EXCEPTION 'User accounts must be created by an authorized Panel Leader'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.panelist_provisioning_requests
  SET consumed_at = now()
  WHERE request_id = v_request_id
    AND consumed_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Provisioning request has already been consumed'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_panelist_provisioning_request(uuid, uuid, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_panelist_provisioning_request(uuid, uuid, text, text, text, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.enforce_panelist_provisioning() FROM PUBLIC, anon, authenticated;
