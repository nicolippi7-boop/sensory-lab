ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS username text,
  ADD COLUMN IF NOT EXISTS first_name text,
  ADD COLUMN IF NOT EXISTS last_name text,
  ADD COLUMN IF NOT EXISTS provisioning_request_id uuid;

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS user_profiles_username_format;

ALTER TABLE public.user_profiles
  ADD CONSTRAINT user_profiles_username_format
  CHECK (
    username IS NULL
    OR (
      char_length(username) BETWEEN 1 AND 63
      AND username ~ '^[a-z0-9]+([.-][a-z0-9]+)*$'
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS user_profiles_username_lower_key
ON public.user_profiles (lower(username))
WHERE username IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS user_profiles_provisioning_request_id_key
ON public.user_profiles (provisioning_request_id)
WHERE provisioning_request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.enforce_panelist_provisioning()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(NEW.raw_app_meta_data ->> 'provisioned_by_panel_leader', 'false') <> 'true' THEN
    RAISE EXCEPTION 'User accounts must be created by an authorized Panel Leader'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS require_panel_leader_provisioning ON auth.users;
CREATE TRIGGER require_panel_leader_provisioning
BEFORE INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.enforce_panelist_provisioning();

CREATE OR REPLACE FUNCTION public.create_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.user_profiles (
    id, email, role, username, first_name, last_name, displayname, provisioning_request_id
  )
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    'panelist',
    NULLIF(NEW.raw_user_meta_data ->> 'username', ''),
    NULLIF(NEW.raw_user_meta_data ->> 'first_name', ''),
    NULLIF(NEW.raw_user_meta_data ->> 'last_name', ''),
    NULLIF(NEW.raw_user_meta_data ->> 'display_name', ''),
    NULLIF(NEW.raw_user_meta_data ->> 'provisioning_request_id', '')::uuid
  )
  ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      username = COALESCE(EXCLUDED.username, public.user_profiles.username),
      first_name = COALESCE(EXCLUDED.first_name, public.user_profiles.first_name),
      last_name = COALESCE(EXCLUDED.last_name, public.user_profiles.last_name),
      displayname = COALESCE(EXCLUDED.displayname, public.user_profiles.displayname),
      provisioning_request_id = COALESCE(EXCLUDED.provisioning_request_id, public.user_profiles.provisioning_request_id);

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS "Users can view their own profile" ON public.user_profiles;
DROP POLICY IF EXISTS "Users can view their own profile or organizers can list panelists" ON public.user_profiles;
CREATE POLICY "Users can view their own profile or organizers can list panelists"
ON public.user_profiles
FOR SELECT
TO authenticated
USING (id = auth.uid() OR public.current_user_is_organizer());

CREATE OR REPLACE FUNCTION public.assign_test_to_username(
  p_test_id text,
  p_username text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.current_user_is_organizer()
     OR NOT public.current_user_owns_test(p_test_id) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT id
  INTO v_user_id
  FROM public.user_profiles
  WHERE lower(username) = lower(trim(p_username))
    AND role = 'panelist';

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Panelist account not found';
  END IF;

  RETURN public.create_test_assignment(p_test_id, v_user_id, auth.uid(), 'invited');
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_panelist_provisioning() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assign_test_to_username(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_test_to_username(text, text) TO authenticated;
