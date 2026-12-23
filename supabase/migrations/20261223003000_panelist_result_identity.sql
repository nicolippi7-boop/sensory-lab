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
  v_panelist_name text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.current_user_is_panelist() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    NULLIF(trim(concat_ws(
      ' ',
      NULLIF(trim(first_name), ''),
      NULLIF(trim(last_name), '')
    )), ''),
    NULLIF(trim(displayname), '')
  )
  INTO v_panelist_name
  FROM public.user_profiles
  WHERE id = auth.uid()
    AND role = 'panelist';

  IF v_panelist_name IS NULL
     OR length(v_panelist_name) > 120
     OR jsonb_typeof(p_responses) <> 'object' THEN
    RAISE EXCEPTION 'Panelist profile name or response data is invalid';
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
    v_panelist_name,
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
