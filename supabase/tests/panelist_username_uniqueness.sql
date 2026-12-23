-- Run against a disposable database with at least two user_profiles rows.
-- The transaction is rolled back, so no profile changes are retained.
BEGIN;

DO $$
DECLARE
  v_ids uuid[];
  v_test_username text := 'constraint.test.' || txid_current()::text;
  v_request_id uuid := gen_random_uuid();
BEGIN
  SELECT array_agg(id ORDER BY id)
  INTO v_ids
  FROM (
    SELECT id
    FROM public.user_profiles
    ORDER BY id
    LIMIT 2
  ) profiles;

  IF COALESCE(array_length(v_ids, 1), 0) < 2 THEN
    RAISE EXCEPTION 'This test requires at least two user_profiles rows';
  END IF;

  UPDATE public.user_profiles
  SET username = v_test_username
  WHERE id = v_ids[1];

  BEGIN
    UPDATE public.user_profiles
    SET username = v_test_username
    WHERE id = v_ids[2];

    RAISE EXCEPTION 'Expected the username uniqueness constraint to reject a duplicate';
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;

  UPDATE public.user_profiles
  SET provisioning_request_id = v_request_id
  WHERE id = v_ids[1];

  BEGIN
    UPDATE public.user_profiles
    SET provisioning_request_id = v_request_id
    WHERE id = v_ids[2];

    RAISE EXCEPTION 'Expected the provisioning request uniqueness constraint to reject a duplicate';
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;
END;
$$;

ROLLBACK;
