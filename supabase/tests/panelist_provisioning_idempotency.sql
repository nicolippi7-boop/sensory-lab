-- Run against a disposable database with an existing organizer profile.
-- The transaction is rolled back, so no provisioning requests are retained.
BEGIN;

SET LOCAL request.jwt.claim.role = 'service_role';

DO $$
DECLARE
  v_organizer_id uuid;
  v_request_id uuid := gen_random_uuid();
  v_username text := 'retry.test.' || txid_current()::text;
  v_first_username text;
  v_retry_username text;
  v_updated_username text;
BEGIN
  SELECT id
  INTO v_organizer_id
  FROM public.user_profiles
  WHERE role = 'organizer'
  ORDER BY id
  LIMIT 1;

  IF v_organizer_id IS NULL THEN
    RAISE EXCEPTION 'This test requires an organizer profile';
  END IF;

  v_first_username := public.prepare_panelist_provisioning_request(
    v_request_id, v_organizer_id, v_username, 'Retry', 'Test', false
  );
  v_retry_username := public.prepare_panelist_provisioning_request(
    v_request_id, v_organizer_id, v_username || '.2', 'Retry', 'Test', false
  );

  IF v_first_username IS DISTINCT FROM v_retry_username THEN
    RAISE EXCEPTION 'Retry returned a different username for the same request';
  END IF;

  v_updated_username := public.prepare_panelist_provisioning_request(
    v_request_id, v_organizer_id, v_username || '.2', 'Retry', 'Test', true
  );

  IF v_updated_username IS DISTINCT FROM (v_username || '.2') THEN
    RAISE EXCEPTION 'An unconsumed request did not accept its collision-resolved username';
  END IF;
END;
$$;

ROLLBACK;
