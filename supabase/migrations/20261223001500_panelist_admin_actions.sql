CREATE OR REPLACE FUNCTION public.revoke_test_assignment(p_assignment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_test_id text;
  v_assignment_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_is_organizer() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT test_id
  INTO v_test_id
  FROM public.test_assignments
  WHERE id = p_assignment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found or access denied';
  END IF;

  PERFORM 1
  FROM public.sensory_tests
  WHERE id = v_test_id
    AND userid = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found or access denied' USING ERRCODE = '42501';
  END IF;

  SELECT status
  INTO v_assignment_status
  FROM public.test_assignments
  WHERE id = p_assignment_id
    AND test_id = v_test_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found or access denied';
  END IF;

  IF v_assignment_status <> 'revoked' THEN
    UPDATE public.test_assignments
    SET status = 'revoked'
    WHERE id = p_assignment_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_test_assignment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_test_assignment(uuid) TO authenticated;
