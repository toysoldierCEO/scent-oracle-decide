-- Dated signed-in layering must not expose a real user's collection to guests.
-- The current guest UI uses its dedicated read-only demo path.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE
  target regprocedure := 'public.get_layer_for_card_mode_v2(uuid,uuid,text,text,numeric,text,text,uuid[])'::regprocedure;
  original text;
  revised text;
  old_guard text := $guard$  if not (
    auth.role() = 'service_role'
    or session_user = 'postgres'
    or (v_auth_user is not null and p_user = v_auth_user)
    or ((auth.role() = 'anon' or v_auth_user is null) and p_user = v_guest_preview_user)
  ) then$guard$;
  new_guard text := $guard$  if (
    auth.role() = 'service_role'
    or session_user = 'postgres'
    or (v_auth_user is not null and p_user = v_auth_user)
  ) is not true then$guard$;
BEGIN
  original := pg_get_functiondef(target);
  IF md5(original) <> 'b6b30945b0532ad2843c1892079550ba' THEN
    RAISE EXCEPTION 'Dated layer RPC definition drifted';
  END IF;
  IF length(original) - length(replace(original, old_guard, '')) <> length(old_guard) THEN
    RAISE EXCEPTION 'Expected exactly one authorization guard';
  END IF;
  revised := replace(original, old_guard, new_guard);
  revised := regexp_replace(revised, E'  v_guest_preview_user constant uuid := ''[0-9a-f-]{36}''::uuid;\\n', '');
  IF strpos(revised, 'v_guest_preview_user') <> 0 THEN
    RAISE EXCEPTION 'Unexpected residual guest account reference';
  END IF;
  EXECUTE revised;
END
$repair$;
REVOKE EXECUTE ON FUNCTION public.get_layer_for_card_mode_v2(uuid,uuid,text,text,numeric,text,text,uuid[]) FROM PUBLIC, anon;
