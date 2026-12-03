-- Remove obsolete personal-collection guest exceptions from legacy recommendation RPCs.
-- Dedicated guest demo APIs are unchanged. Preserve owner and service access.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE
  item record;
  original text;
  revised text;
  old_guard text;
  new_guard text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.get_layer_for_card_mode_v1(uuid,uuid,text,text,numeric,text,text,uuid[])'::regprocedure, 'c4a3e1a8c11a89f76b45bf91729617a8', 'p_user'),
    ('public.get_layer_for_pick_v1(uuid,uuid,numeric,text,text,text)'::regprocedure, 'c59de51ba95073a6d21c8419ae3abd4c', 'p_user_id'),
    ('public.get_todays_oracle_v3(uuid,numeric,text,text,text)'::regprocedure, '86d28c618b9059cc4950d371566de9b9', 'p_user_id')
  ) AS targets(target, expected_hash, user_param)
  LOOP
    original := pg_get_functiondef(item.target);
    IF md5(original) <> item.expected_hash THEN
      RAISE EXCEPTION 'Authorization target drifted: %', item.target;
    END IF;
    old_guard := format($guard$  if not (
    auth.role() = 'service_role'
    or session_user = 'postgres'
    or (v_auth_user is not null and %1$s = v_auth_user)
    or ((auth.role() = 'anon' or v_auth_user is null) and %1$s = v_guest_preview_user)
  ) then$guard$, item.user_param);
    new_guard := format($guard$  if (
    auth.role() = 'service_role'
    or session_user = 'postgres'
    or (v_auth_user is not null and %1$s = v_auth_user)
  ) is not true then$guard$, item.user_param);
    IF length(original) - length(replace(original, old_guard, '')) <> length(old_guard) THEN
      RAISE EXCEPTION 'Unexpected authorization structure: %', item.target;
    END IF;
    revised := replace(original, old_guard, new_guard);
    revised := regexp_replace(revised, E'  v_guest_preview_user constant uuid := ''[0-9a-f-]{36}''::uuid;\\n', '');
    IF strpos(revised, 'v_guest_preview_user') <> 0 THEN
      RAISE EXCEPTION 'Residual guest account reference: %', item.target;
    END IF;
    EXECUTE revised;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', item.target);
  END LOOP;
END
$repair$;
