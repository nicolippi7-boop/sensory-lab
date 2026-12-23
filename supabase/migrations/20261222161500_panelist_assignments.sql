-- Panelists can only run tests assigned to their authenticated account.
-- Apply after database-schema.sql.

UPDATE public.user_profiles
SET role = 'panelist'
WHERE role = 'judge';

ALTER TABLE public.user_profiles
  ALTER COLUMN role SET DEFAULT 'panelist';

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS user_profiles_role_check;

ALTER TABLE public.user_profiles
  ADD CONSTRAINT user_profiles_role_check
  CHECK (role IN ('panelist', 'organizer'));

INSERT INTO public.user_profiles (id, email, role)
SELECT id, COALESCE(email, ''), 'panelist'
FROM auth.users
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.create_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.user_profiles (id, email, role)
  VALUES (NEW.id, COALESCE(NEW.email, ''), 'panelist')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_profile
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.create_user_profile();

DROP POLICY IF EXISTS "Users can update their own profile" ON public.user_profiles;
DROP POLICY IF EXISTS "Users can view their own profile" ON public.user_profiles;
CREATE POLICY "Users can view their own profile"
ON public.user_profiles
FOR SELECT
TO authenticated
USING (id = auth.uid());

REVOKE ALL ON public.user_profiles FROM anon, authenticated;
GRANT SELECT ON public.user_profiles TO authenticated;

CREATE TABLE IF NOT EXISTS public.test_private_config (
  test_id text PRIMARY KEY REFERENCES public.sensory_tests(id) ON DELETE CASCADE,
  correct_odd_sample_code text
);

INSERT INTO public.test_private_config (test_id, correct_odd_sample_code)
SELECT id, config ->> 'correctOddSampleCode'
FROM public.sensory_tests
WHERE config ? 'correctOddSampleCode'
ON CONFLICT (test_id) DO UPDATE
SET correct_odd_sample_code = EXCLUDED.correct_odd_sample_code;

UPDATE public.sensory_tests
SET config = config - 'correctOddSampleCode'
WHERE config ? 'correctOddSampleCode';

CREATE TABLE IF NOT EXISTS public.test_assignment_sequences (
  test_id text PRIMARY KEY REFERENCES public.sensory_tests(id) ON DELETE CASCADE,
  next_assignment_number bigint NOT NULL DEFAULT 1 CHECK (next_assignment_number > 0),
  base_sample_order jsonb NOT NULL CHECK (jsonb_typeof(base_sample_order) = 'array'),
  randomized boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.test_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id text NOT NULL REFERENCES public.sensory_tests(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_by uuid NOT NULL REFERENCES auth.users(id),
  assignment_number bigint NOT NULL CHECK (assignment_number > 0),
  status text NOT NULL DEFAULT 'invited'
    CHECK (status IN ('invited', 'active', 'completed', 'revoked')),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  CONSTRAINT test_assignments_test_number_key UNIQUE (test_id, assignment_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS test_assignments_live_user_test_key
ON public.test_assignments (test_id, user_id)
WHERE status <> 'revoked';

CREATE INDEX IF NOT EXISTS test_assignments_user_status_idx
ON public.test_assignments (user_id, status);

CREATE INDEX IF NOT EXISTS test_assignments_test_status_idx
ON public.test_assignments (test_id, status);

CREATE TABLE IF NOT EXISTS public.test_assignment_samples (
  assignment_id uuid NOT NULL REFERENCES public.test_assignments(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  product_id text NOT NULL,
  product_name text NOT NULL,
  sample_code text NOT NULL,
  PRIMARY KEY (assignment_id, position)
);

CREATE UNIQUE INDEX IF NOT EXISTS test_assignment_samples_code_key
ON public.test_assignment_samples (assignment_id, lower(sample_code));

CREATE TABLE IF NOT EXISTS public.test_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id text NOT NULL REFERENCES public.sensory_tests(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL REFERENCES auth.users(id),
  expires_at timestamptz NOT NULL,
  max_uses integer NOT NULL CHECK (max_uses BETWEEN 1 AND 500),
  redeemed_count integer NOT NULL DEFAULT 0
    CHECK (redeemed_count >= 0 AND redeemed_count <= max_uses),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS test_invites_test_id_idx
ON public.test_invites (test_id);

ALTER TABLE public.judge_results
  ADD COLUMN IF NOT EXISTS assignment_id uuid
  REFERENCES public.test_assignments(id) ON DELETE SET NULL;

ALTER TABLE public.judge_results
  ALTER COLUMN submittedat TYPE timestamptz
  USING submittedat AT TIME ZONE 'UTC';

ALTER TABLE public.judge_results
  DROP CONSTRAINT IF EXISTS judge_results_assignment_id_key;

ALTER TABLE public.judge_results
  ADD CONSTRAINT judge_results_assignment_id_key UNIQUE (assignment_id);

CREATE OR REPLACE FUNCTION public.current_user_is_organizer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role = 'organizer'
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_is_panelist()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND role = 'panelist'
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_owns_test(p_test_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.sensory_tests
    WHERE id = p_test_id
      AND userid = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_can_access_assignment(p_assignment_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.test_assignments a
    WHERE a.id = p_assignment_id
      AND a.status <> 'revoked'
      AND (
        a.user_id = auth.uid()
        OR (
          public.current_user_is_organizer()
          AND public.current_user_owns_test(a.test_id)
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.current_user_is_organizer() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_user_is_panelist() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_user_owns_test(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_user_can_access_assignment(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_is_organizer() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_is_panelist() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_owns_test(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_can_access_assignment(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_sensory_test(
  p_id text,
  p_name text,
  p_type text,
  p_status text,
  p_config jsonb,
  p_correct_odd_sample_code text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_is_organizer() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('active', 'closed')
     OR jsonb_typeof(p_config) <> 'object'
     OR p_config ? 'correctOddSampleCode' THEN
    RAISE EXCEPTION 'Invalid test configuration';
  END IF;

  INSERT INTO public.sensory_tests (id, userid, name, type, status, config)
  VALUES (p_id, auth.uid(), trim(p_name), p_type, p_status, p_config);

  IF NULLIF(trim(p_correct_odd_sample_code), '') IS NOT NULL THEN
    INSERT INTO public.test_private_config (test_id, correct_odd_sample_code)
    VALUES (p_id, trim(p_correct_odd_sample_code));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_sensory_test(
  p_id text,
  p_name text,
  p_type text,
  p_status text,
  p_config jsonb,
  p_correct_odd_sample_code text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old_secret text;
  v_has_assignments boolean;
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.current_user_is_organizer()
     OR NOT public.current_user_owns_test(p_id) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.sensory_tests
  WHERE id = p_id
    AND userid = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test not found or access denied';
  END IF;

  IF p_status NOT IN ('active', 'closed')
     OR jsonb_typeof(p_config) <> 'object'
     OR p_config ? 'correctOddSampleCode' THEN
    RAISE EXCEPTION 'Invalid test configuration';
  END IF;

  SELECT correct_odd_sample_code
  INTO v_old_secret
  FROM public.test_private_config
  WHERE test_id = p_id;

  SELECT EXISTS (
    SELECT 1
    FROM public.test_assignments
    WHERE test_id = p_id
      AND status <> 'revoked'
  )
  INTO v_has_assignments;

  IF v_has_assignments
     AND v_old_secret IS DISTINCT FROM NULLIF(trim(p_correct_odd_sample_code), '') THEN
    RAISE EXCEPTION 'Test configuration cannot change after assignments exist';
  END IF;

  UPDATE public.sensory_tests
  SET name = trim(p_name),
      type = p_type,
      status = p_status,
      config = p_config,
      updatedat = now()
  WHERE id = p_id
    AND userid = auth.uid();

  IF NULLIF(trim(p_correct_odd_sample_code), '') IS NULL THEN
    DELETE FROM public.test_private_config WHERE test_id = p_id;
  ELSE
    INSERT INTO public.test_private_config (test_id, correct_odd_sample_code)
    VALUES (p_id, trim(p_correct_odd_sample_code))
    ON CONFLICT (test_id) DO UPDATE
    SET correct_odd_sample_code = EXCLUDED.correct_odd_sample_code;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_private_test_config_key()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.config ? 'correctOddSampleCode' THEN
    RAISE EXCEPTION 'Correct sample code must be stored in private configuration';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reject_private_test_config_key ON public.sensory_tests;
CREATE TRIGGER reject_private_test_config_key
BEFORE INSERT OR UPDATE ON public.sensory_tests
FOR EACH ROW EXECUTE FUNCTION public.reject_private_test_config_key();

REVOKE INSERT, UPDATE ON public.sensory_tests FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.test_private_config FROM anon, authenticated;

ALTER TABLE public.test_assignment_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_assignment_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_private_config ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.test_assignment_sequences FROM anon, authenticated;
REVOKE ALL ON public.test_assignments, public.test_assignment_samples, public.test_invites FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.test_assignments FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.test_assignment_samples FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.test_invites FROM anon, authenticated;
REVOKE ALL ON public.test_private_config FROM anon, authenticated;
GRANT SELECT ON public.test_assignments, public.test_assignment_samples, public.test_invites TO authenticated;
GRANT SELECT ON public.test_private_config TO authenticated;

DROP POLICY IF EXISTS "Users can view only their own tests" ON public.sensory_tests;
DROP POLICY IF EXISTS "Users can create their own tests" ON public.sensory_tests;
DROP POLICY IF EXISTS "Users can update only their own tests" ON public.sensory_tests;
DROP POLICY IF EXISTS "Users can delete their own tests" ON public.sensory_tests;
CREATE POLICY "Organizers manage owned tests and panelists read assignments"
ON public.sensory_tests
FOR SELECT
TO authenticated
USING (
  (userid = auth.uid() AND public.current_user_is_organizer())
  OR EXISTS (
    SELECT 1
    FROM public.test_assignments a
    WHERE a.test_id = sensory_tests.id
      AND a.user_id = auth.uid()
      AND a.status <> 'revoked'
  )
);

CREATE POLICY "Organizers create owned tests"
ON public.sensory_tests
FOR INSERT
TO authenticated
WITH CHECK (
  userid = auth.uid()
  AND public.current_user_is_organizer()
);

CREATE POLICY "Organizers update owned tests"
ON public.sensory_tests
FOR UPDATE
TO authenticated
USING (userid = auth.uid() AND public.current_user_is_organizer())
WITH CHECK (userid = auth.uid() AND public.current_user_is_organizer());

CREATE POLICY "Organizers delete owned tests"
ON public.sensory_tests
FOR DELETE
TO authenticated
USING (userid = auth.uid() AND public.current_user_is_organizer());

REVOKE ALL ON FUNCTION public.create_sensory_test(text, text, text, text, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_sensory_test(text, text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_sensory_test(text, text, text, text, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_sensory_test(text, text, text, text, jsonb, text) TO authenticated;

CREATE POLICY "Users read their assignments and organizers read owned assignments"
ON public.test_assignments
FOR SELECT
TO authenticated
USING (
  user_id = auth.uid()
  OR (
    public.current_user_is_organizer()
    AND public.current_user_owns_test(test_id)
  )
);

CREATE POLICY "Users read samples for accessible assignments"
ON public.test_assignment_samples
FOR SELECT
TO authenticated
USING (public.current_user_can_access_assignment(assignment_id));

CREATE POLICY "Organizers read invites for owned tests"
ON public.test_invites
FOR SELECT
TO authenticated
USING (
  public.current_user_is_organizer()
  AND public.current_user_owns_test(test_id)
);

CREATE POLICY "Organizers read private test configuration"
ON public.test_private_config
FOR SELECT
TO authenticated
USING (
  public.current_user_is_organizer()
  AND public.current_user_owns_test(test_id)
);

DROP POLICY IF EXISTS "Test owners can view results from their tests" ON public.judge_results;
DROP POLICY IF EXISTS "Users can view their own submitted results" ON public.judge_results;
DROP POLICY IF EXISTS "Users can submit results for any test" ON public.judge_results;
DROP POLICY IF EXISTS "Users can update only their own results" ON public.judge_results;
DROP POLICY IF EXISTS "Test owners can delete results from their tests" ON public.judge_results;

CREATE POLICY "Organizers and assigned panelists read results"
ON public.judge_results
FOR SELECT
TO authenticated
USING (
  (
    public.current_user_is_organizer()
    AND public.current_user_owns_test(testid)
  )
  OR (
    assignment_id IS NOT NULL
    AND public.current_user_can_access_assignment(assignment_id)
  )
);

REVOKE INSERT, UPDATE, DELETE ON public.judge_results FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_test_assignment(
  p_test_id text,
  p_user_id uuid,
  p_assigned_by uuid,
  p_status text DEFAULT 'invited'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_test public.sensory_tests%ROWTYPE;
  v_existing_id uuid;
  v_sequence public.test_assignment_sequences%ROWTYPE;
  v_assignment_id uuid;
  v_assignment_number bigint;
  v_sample_count integer;
  v_unique_code_count integer;
  v_unique_product_count integer;
  v_product_count integer;
  v_position integer;
  v_item jsonb;
  v_randomized boolean;
BEGIN
  IF p_status NOT IN ('invited', 'active') THEN
    RAISE EXCEPTION 'Invalid initial assignment status';
  END IF;

  SELECT *
  INTO v_test
  FROM public.sensory_tests
  WHERE id = p_test_id
  FOR UPDATE;

  IF NOT FOUND OR v_test.status <> 'active' THEN
    RAISE EXCEPTION 'Test is not active';
  END IF;

  SELECT id
  INTO v_existing_id
  FROM public.test_assignments
  WHERE test_id = p_test_id
    AND user_id = p_user_id
    AND status <> 'revoked';

  IF FOUND THEN
    RETURN v_existing_id;
  END IF;

  v_randomized := COALESCE((v_test.config ->> 'randomizePresentation')::boolean, false);

  IF jsonb_typeof(v_test.config -> 'products') <> 'array' THEN
    RAISE EXCEPTION 'Test has no sample products';
  END IF;

  v_product_count := jsonb_array_length(v_test.config -> 'products');
  IF v_product_count = 0 THEN
    RAISE EXCEPTION 'Test has no sample products';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_test.config -> 'products') AS product(value)
    WHERE jsonb_typeof(product.value) <> 'object'
       OR NULLIF(trim(product.value ->> 'id'), '') IS NULL
       OR NULLIF(trim(product.value ->> 'name'), '') IS NULL
       OR NULLIF(trim(product.value ->> 'code'), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Every sample must have a name, code, and identifier';
  END IF;

  SELECT count(DISTINCT lower(trim(product.value ->> 'code')))::integer
  INTO v_unique_code_count
  FROM jsonb_array_elements(v_test.config -> 'products') AS product(value);

  SELECT count(DISTINCT trim(product.value ->> 'id'))::integer
  INTO v_unique_product_count
  FROM jsonb_array_elements(v_test.config -> 'products') AS product(value);

  IF v_unique_code_count <> v_product_count OR v_unique_product_count <> v_product_count THEN
    RAISE EXCEPTION 'Sample identifiers and codes must be unique';
  END IF;

  INSERT INTO public.test_assignment_sequences (test_id, base_sample_order, randomized)
  SELECT
    p_test_id,
    jsonb_agg(p.value ORDER BY
      CASE WHEN v_randomized THEN random() ELSE p.ordinality::double precision END
    ),
    v_randomized
  FROM jsonb_array_elements(v_test.config -> 'products') WITH ORDINALITY AS p(value, ordinality)
  ON CONFLICT (test_id) DO NOTHING;

  SELECT *
  INTO v_sequence
  FROM public.test_assignment_sequences
  WHERE test_id = p_test_id
  FOR UPDATE;

  v_assignment_number := v_sequence.next_assignment_number;
  v_sample_count := jsonb_array_length(v_sequence.base_sample_order);

  UPDATE public.test_assignment_sequences
  SET next_assignment_number = next_assignment_number + 1
  WHERE test_id = p_test_id;

  v_assignment_id := gen_random_uuid();

  INSERT INTO public.test_assignments (
    id, test_id, user_id, assigned_by, assignment_number, status
  )
  VALUES (
    v_assignment_id, p_test_id, p_user_id, p_assigned_by, v_assignment_number, p_status
  );

  v_position := 0;
  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(v_sequence.base_sample_order) WITH ORDINALITY
    ORDER BY ordinality
  LOOP
    v_position := v_position + 1;

    IF v_sequence.randomized THEN
      v_position := (
        (v_position - 1 + ((v_assignment_number - 1) % v_sample_count)::integer)
        % v_sample_count
      ) + 1;
    END IF;

    INSERT INTO public.test_assignment_samples (
      assignment_id, position, product_id, product_name, sample_code
    )
    VALUES (
      v_assignment_id,
      v_position,
      trim(v_item ->> 'id'),
      trim(v_item ->> 'name'),
      trim(v_item ->> 'code')
    );
  END LOOP;

  RETURN v_assignment_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_test_invite(
  p_test_id text,
  p_token_hash text,
  p_max_uses integer DEFAULT 1,
  p_expires_in_days integer DEFAULT 7
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invite_id uuid;
  v_test_status text;
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.current_user_is_organizer()
     OR NOT public.current_user_owns_test(p_test_id) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  IF p_token_hash !~ '^[0-9a-f]{64}$'
     OR p_max_uses NOT BETWEEN 1 AND 500
     OR p_expires_in_days NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'Invalid invite options';
  END IF;

  SELECT status INTO v_test_status
  FROM public.sensory_tests
  WHERE id = p_test_id
  FOR SHARE;

  IF v_test_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Test is not active';
  END IF;

  INSERT INTO public.test_invites (
    test_id, token_hash, created_by, expires_at, max_uses
  )
  VALUES (
    p_test_id,
    p_token_hash,
    auth.uid(),
    now() + make_interval(days => p_expires_in_days),
    p_max_uses
  )
  RETURNING id INTO v_invite_id;

  RETURN v_invite_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.redeem_test_invite(p_token_hash text)
RETURNS TABLE (assignment_id uuid, test_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invite public.test_invites%ROWTYPE;
  v_existing_id uuid;
  v_assignment_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_is_panelist() THEN
    RAISE EXCEPTION 'Invite is invalid or unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_invite
  FROM public.test_invites
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invite is invalid or unavailable';
  END IF;

  SELECT a.id
  INTO v_existing_id
  FROM public.test_assignments a
  WHERE a.test_id = v_invite.test_id
    AND a.user_id = auth.uid()
    AND a.status <> 'revoked';

  IF FOUND THEN
    RETURN QUERY SELECT v_existing_id, v_invite.test_id;
    RETURN;
  END IF;

  IF v_invite.expires_at <= now()
     OR v_invite.redeemed_count >= v_invite.max_uses THEN
    RAISE EXCEPTION 'Invite is invalid or unavailable';
  END IF;

  v_assignment_id := public.create_test_assignment(
    v_invite.test_id, auth.uid(), v_invite.created_by, 'invited'
  );

  UPDATE public.test_invites
  SET redeemed_count = redeemed_count + 1
  WHERE id = v_invite.id;

  RETURN QUERY SELECT v_assignment_id, v_invite.test_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_test_to_email(
  p_test_id text,
  p_email text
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

  SELECT u.id
  INTO v_user_id
  FROM auth.users u
  JOIN public.user_profiles p ON p.id = u.id
  WHERE lower(u.email) = lower(trim(p_email))
    AND p.role = 'panelist';

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Panelist account not found';
  END IF;

  RETURN public.create_test_assignment(p_test_id, v_user_id, auth.uid(), 'invited');
END;
$$;

CREATE OR REPLACE FUNCTION public.start_test_assignment(p_assignment_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_assignment public.test_assignments%ROWTYPE;
  v_test_id text;
  v_test_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_is_panelist() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT test_id
  INTO v_test_id
  FROM public.test_assignments
  WHERE id = p_assignment_id
    AND user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment is unavailable';
  END IF;

  SELECT status INTO v_test_status
  FROM public.sensory_tests
  WHERE id = v_test_id
  FOR SHARE;

  IF v_test_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Test is not active';
  END IF;

  SELECT *
  INTO v_assignment
  FROM public.test_assignments
  WHERE id = p_assignment_id
    AND user_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_assignment.status = 'revoked' THEN
    RAISE EXCEPTION 'Assignment is unavailable';
  END IF;

  IF v_assignment.status = 'completed' THEN
    RAISE EXCEPTION 'Assignment is already completed';
  END IF;

  UPDATE public.test_assignments
  SET status = 'active',
      started_at = COALESCE(started_at, now())
  WHERE id = p_assignment_id;

  RETURN p_assignment_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_assignment_result(
  p_assignment_id uuid,
  p_judge_name text,
  p_responses jsonb,
  p_triangle_selection text DEFAULT NULL,
  p_paired_selection text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_assignment public.test_assignments%ROWTYPE;
  v_test_id text;
  v_test_owner uuid;
  v_test_status text;
  v_result_id text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_is_panelist() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  IF length(trim(COALESCE(p_judge_name, ''))) = 0
     OR length(p_judge_name) > 120
     OR jsonb_typeof(p_responses) <> 'object' THEN
    RAISE EXCEPTION 'Invalid response data';
  END IF;

  SELECT test_id
  INTO v_test_id
  FROM public.test_assignments
  WHERE id = p_assignment_id
    AND user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment is unavailable';
  END IF;

  SELECT userid, status
  INTO v_test_owner, v_test_status
  FROM public.sensory_tests
  WHERE id = v_test_id
  FOR SHARE;

  SELECT *
  INTO v_assignment
  FROM public.test_assignments
  WHERE id = p_assignment_id
    AND user_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_assignment.status = 'revoked' THEN
    RAISE EXCEPTION 'Assignment is unavailable';
  END IF;

  IF v_assignment.status = 'completed' THEN
    SELECT id INTO v_result_id
    FROM public.judge_results
    WHERE assignment_id = p_assignment_id;

    IF v_result_id IS NULL THEN
      RAISE EXCEPTION 'Completed assignment is missing its response';
    END IF;

    RETURN v_result_id;
  END IF;

  IF v_test_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Test is not active';
  END IF;

  IF v_assignment.status <> 'active' THEN
    RAISE EXCEPTION 'Assignment has not been started';
  END IF;

  INSERT INTO public.judge_results (
    id, testid, userid, testuserid, judgename, responses,
    submittedat, triangleselection, pairedselection, assignment_id
  )
  VALUES (
    gen_random_uuid()::text,
    v_assignment.test_id,
    auth.uid(),
    v_test_owner,
    trim(p_judge_name),
    p_responses,
    now(),
    p_triangle_selection,
    p_paired_selection,
    p_assignment_id
  )
  ON CONFLICT (assignment_id) DO NOTHING
  RETURNING id INTO v_result_id;

  IF v_result_id IS NULL THEN
    SELECT id INTO v_result_id
    FROM public.judge_results
    WHERE assignment_id = p_assignment_id;
  END IF;

  UPDATE public.test_assignments
  SET status = 'completed',
      completed_at = now()
  WHERE id = p_assignment_id;

  RETURN v_result_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_test_results(p_test_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.current_user_is_organizer()
     OR NOT public.current_user_owns_test(p_test_id) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.sensory_tests
  WHERE id = p_test_id
    AND userid = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test not found or access denied';
  END IF;

  DELETE FROM public.judge_results
  WHERE testid = p_test_id
    AND assignment_id IS NOT NULL;

  UPDATE public.test_assignments
  SET status = 'invited',
      completed_at = NULL,
      started_at = NULL
  WHERE test_id = p_test_id
    AND status = 'completed';
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_assigned_test_config_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.config IS DISTINCT FROM OLD.config OR NEW.type IS DISTINCT FROM OLD.type)
     AND EXISTS (
       SELECT 1
       FROM public.test_assignments
       WHERE test_id = OLD.id
         AND status <> 'revoked'
     ) THEN
    RAISE EXCEPTION 'Test configuration cannot change after assignments exist';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_assigned_test_config_changes ON public.sensory_tests;
CREATE TRIGGER prevent_assigned_test_config_changes
BEFORE UPDATE OF config, type ON public.sensory_tests
FOR EACH ROW EXECUTE FUNCTION public.prevent_assigned_test_config_changes();

CREATE OR REPLACE VIEW public.panelist_tests
WITH (security_invoker = true)
AS
SELECT
  t.id,
  a.user_id AS owner_user_id,
  t.name,
  t.type,
  t.createdat,
  t.status,
  t.config - 'correctOddSampleCode' AS config,
  a.id AS assignment_id,
  a.status AS assignment_status,
  COALESCE(sample_data.sample_order, '[]'::jsonb) AS sample_order
FROM public.test_assignments a
JOIN public.sensory_tests t ON t.id = a.test_id
LEFT JOIN LATERAL (
  SELECT jsonb_agg(
    jsonb_build_object(
      'id', s.product_id,
      'name', s.product_name,
      'code', s.sample_code
    )
    ORDER BY s.position
  ) AS sample_order
  FROM public.test_assignment_samples s
  WHERE s.assignment_id = a.id
) sample_data ON true
WHERE a.user_id = auth.uid()
  AND a.status <> 'revoked';

REVOKE ALL ON public.panelist_tests FROM anon, PUBLIC;
GRANT SELECT ON public.panelist_tests TO authenticated;

REVOKE ALL ON FUNCTION public.create_test_assignment(text, uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_user_profile() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reject_private_test_config_key() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_assigned_test_config_changes() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_test_invite(text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.redeem_test_invite(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assign_test_to_email(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.start_test_assignment(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_assignment_result(uuid, text, jsonb, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reset_test_results(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_test_invite(text, text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_test_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_test_to_email(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_test_assignment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_assignment_result(uuid, text, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reset_test_results(text) TO authenticated;

-- Promote the first Panel Leader manually after applying the migration:
-- UPDATE public.user_profiles
-- SET role = 'organizer'
-- WHERE id = (SELECT id FROM auth.users WHERE lower(email) = lower('leader@example.com'));
