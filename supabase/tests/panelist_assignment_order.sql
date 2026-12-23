BEGIN;

DO $$
DECLARE
  v_owner_id uuid := gen_random_uuid();
  v_panelist_id uuid;
  v_assignment_id uuid;
  v_first_assignment_id uuid;
  v_test_id text := 'assignment-order-' || gen_random_uuid()::text;
  v_index integer;
  v_product_count integer := 4;
  v_products jsonb := '[
    {"id":"p1","name":"Product 1","code":"101"},
    {"id":"p2","name":"Product 2","code":"202"},
    {"id":"p3","name":"Product 3","code":"303"},
    {"id":"p4","name":"Product 4","code":"404"}
  ]'::jsonb;
BEGIN
  INSERT INTO auth.users (id, email)
  VALUES (v_owner_id, v_owner_id::text || '@assignment-test.invalid');

  UPDATE public.user_profiles
  SET role = 'organizer'
  WHERE id = v_owner_id;

  INSERT INTO public.sensory_tests (id, userid, name, type, status, config)
  VALUES (
    v_test_id,
    v_owner_id,
    'Assignment order integration test',
    'QDA',
    'active',
    jsonb_build_object('products', v_products, 'randomizePresentation', true)
  );

  FOR v_index IN 1..v_product_count LOOP
    v_panelist_id := gen_random_uuid();
    INSERT INTO auth.users (id, email)
    VALUES (v_panelist_id, v_panelist_id::text || '@assignment-test.invalid');

    v_assignment_id := public.create_test_assignment(
      v_test_id, v_panelist_id, v_owner_id, 'invited'
    );

    IF v_index = 1 THEN
      v_first_assignment_id := v_assignment_id;
      IF public.create_test_assignment(v_test_id, v_panelist_id, v_owner_id, 'invited')
         IS DISTINCT FROM v_first_assignment_id THEN
        RAISE EXCEPTION 'Repeated assignment creation was not idempotent';
      END IF;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT sample_code
    FROM public.test_assignment_samples s
    JOIN public.test_assignments a ON a.id = s.assignment_id
    WHERE a.test_id = v_test_id
    GROUP BY sample_code
    HAVING count(DISTINCT position) <> v_product_count
  ) THEN
    RAISE EXCEPTION 'Sample positions are not balanced across assignments';
  END IF;
END;
$$;

ROLLBACK;
