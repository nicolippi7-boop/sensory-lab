-- Run against a disposable database after the panelist admin-actions migration.
-- Requires an existing organizer and panelist profile; all test data is rolled back.
BEGIN;

DO $$
DECLARE
  v_owner_id uuid;
  v_panelist_id uuid;
  v_assignment_id uuid;
  v_test_id text := 'assignment-revocation-' || gen_random_uuid()::text;
  v_result_id text := 'revocation-result-' || gen_random_uuid()::text;
BEGIN
  SELECT id INTO v_owner_id
  FROM public.user_profiles
  WHERE role = 'organizer'
  ORDER BY id
  LIMIT 1;

  SELECT id INTO v_panelist_id
  FROM public.user_profiles
  WHERE role = 'panelist'
  ORDER BY id
  LIMIT 1;

  IF v_owner_id IS NULL OR v_panelist_id IS NULL THEN
    RAISE EXCEPTION 'This test requires an organizer and a panelist profile';
  END IF;

  INSERT INTO public.sensory_tests (id, userid, name, type, status, config)
  VALUES (
    v_test_id,
    v_owner_id,
    'Assignment revocation integration test',
    'QDA',
    'active',
    '{"products":[{"id":"p1","name":"Product 1","code":"101"},{"id":"p2","name":"Product 2","code":"202"}]}'::jsonb
  );

  v_assignment_id := public.create_test_assignment(v_test_id, v_panelist_id, v_owner_id, 'invited');
  UPDATE public.test_assignments
  SET status = 'completed', completed_at = now()
  WHERE id = v_assignment_id;

  INSERT INTO public.judge_results (
    id, testid, userid, testuserid, judgename, responses, assignment_id
  )
  VALUES (
    v_result_id, v_test_id, v_panelist_id, v_owner_id, 'Test panelist',
    '{"generalNotes":"response preserved"}'::jsonb, v_assignment_id
  );

  PERFORM set_config('request.jwt.claim.sub', v_owner_id::text, true);

  PERFORM public.revoke_test_assignment(v_assignment_id);
  PERFORM public.revoke_test_assignment(v_assignment_id);

  IF (SELECT status FROM public.test_assignments WHERE id = v_assignment_id) <> 'revoked' THEN
    RAISE EXCEPTION 'Assignment was not revoked';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.judge_results
    WHERE id = v_result_id
      AND responses ->> 'generalNotes' = 'response preserved'
  ) THEN
    RAISE EXCEPTION 'Revoking an assignment must preserve submitted responses';
  END IF;
END;
$$;

ROLLBACK;
