-- Run against a disposable database after the panelist result-identity migration.
-- Requires an existing organizer and panelist profile; all test data is rolled back.
BEGIN;

DO $$
DECLARE
  v_owner_id uuid;
  v_panelist_id uuid;
  v_expected_name text;
  v_assignment_id uuid;
  v_result_id text;
  v_test_id text := 'result-identity-' || gen_random_uuid()::text;
BEGIN
  SELECT id
  INTO v_owner_id
  FROM public.user_profiles
  WHERE role = 'organizer'
  ORDER BY id
  LIMIT 1;

  SELECT id,
    COALESCE(
      NULLIF(trim(concat_ws(
        ' ',
        NULLIF(trim(first_name), ''),
        NULLIF(trim(last_name), '')
      )), ''),
      NULLIF(trim(displayname), '')
    )
  INTO v_panelist_id, v_expected_name
  FROM public.user_profiles
  WHERE role = 'panelist'
    AND (
      NULLIF(trim(first_name), '') IS NOT NULL
      OR NULLIF(trim(last_name), '') IS NOT NULL
      OR NULLIF(trim(displayname), '') IS NOT NULL
    )
  ORDER BY id
  LIMIT 1;

  IF v_owner_id IS NULL OR v_panelist_id IS NULL OR v_expected_name IS NULL THEN
    RAISE EXCEPTION 'This test requires organizer and panelist profiles with a name';
  END IF;

  INSERT INTO public.sensory_tests (id, userid, name, type, status, config)
  VALUES (
    v_test_id,
    v_owner_id,
    'Panelist result identity integration test',
    'QDA',
    'active',
    '{"products":[{"id":"p1","name":"Product 1","code":"101"},{"id":"p2","name":"Product 2","code":"202"}]}'::jsonb
  );

  v_assignment_id := public.create_test_assignment(
    v_test_id, v_panelist_id, v_owner_id, 'invited'
  );

  PERFORM set_config('request.jwt.claim.sub', v_panelist_id::text, true);
  PERFORM public.start_test_assignment(v_assignment_id);
  v_result_id := public.submit_assignment_result(
    v_assignment_id,
    'Browser supplied spoof name',
    '{"generalNotes":"identity test"}'::jsonb
  );

  IF NOT EXISTS (
    SELECT 1
    FROM public.judge_results
    WHERE id = v_result_id
      AND judgename = v_expected_name
  ) THEN
    RAISE EXCEPTION 'Submitted result did not use the panelist profile name';
  END IF;
END;
$$;

ROLLBACK;
