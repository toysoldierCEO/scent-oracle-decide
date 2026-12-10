-- Repair only the search and detail read contracts. No catalog or observation DML.
SET LOCAL search_path = pg_catalog, public, extensions;
SET LOCAL lock_timeout = '5s';

DO $repair$
DECLARE
  baseline record;
  fragment record;
  target regprocedure;
  original text;
  updated text;
BEGIN
  IF md5(pg_get_viewdef('public.fragrance_catalog_canonical_v1'::regclass, true))
       IS DISTINCT FROM '49fdce37e319eab0c758f3393a65aea4'
     OR md5(pg_get_viewdef('public.fragrance_canonical_resolution_v1'::regclass, true))
       IS DISTINCT FROM 'ec9c1abdb67d5d103003ead728e06546'
     OR NOT EXISTS (
       SELECT 1 FROM pg_index i
       WHERE i.indexrelid = to_regclass('public.fragrance_canonical_aliases_v1_one_active_alias_idx')
         AND i.indrelid = 'public.fragrance_canonical_aliases_v1'::regclass
         AND i.indisvalid AND i.indisunique
     ) THEN
    RAISE EXCEPTION 'Search identity dependency drift';
  END IF;

  FOR baseline IN
    SELECT * FROM (VALUES
      ('public.get_fragrance_profile_v1(uuid,uuid)','72a3cd7304667b7281beb8921ae26b0c','{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'::aclitem[],true),
      ('public.search_odara_v1(uuid,text,boolean,integer)','375582c98cec7d31f721f92a0b06b556','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'::aclitem[],true),
      ('public.search_odara_v2(uuid,text,boolean,integer)','74cb29191c26b670940524b721774060','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'::aclitem[],false),
      ('public.search_odara_v3(uuid,text,boolean,integer)','707389709d9c7b591df15a7b9f765cdc','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'::aclitem[],false)
    ) AS expected(signature, fingerprint, acl, repair)
  LOOP
    target := to_regprocedure(baseline.signature);
    SELECT pg_get_functiondef(p.oid) INTO original
    FROM pg_proc p
    WHERE p.oid = target AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
      AND p.proacl @> baseline.acl AND p.proacl <@ baseline.acl;

    IF md5(original) IS DISTINCT FROM baseline.fingerprint THEN
      RAISE EXCEPTION 'Functional contract or authorization drift: %', baseline.signature;
    END IF;
    IF NOT baseline.repair THEN CONTINUE; END IF;

    updated := original;
    FOR fragment IN
      SELECT * FROM (VALUES
        ('search_odara_v1', $old$  collection_state as (
    select distinct on (uc.fragrance_id)
      uc.fragrance_id,
      uc.status
    from public.user_collection_canonical_product_v1 uc
    where uc.user_id = p_user
    order by
      uc.fragrance_id,
      case uc.status
        when 'signature' then 0
        when 'owned' then 1
        when 'liked' then 2
        when 'would_buy' then 3
        when 'maybe' then 4
        else 9
      end
  ),
$old$, $new$  -- Only reviewed, active redirects can collapse two catalog rows. Keep
  -- unresolved identities and different known concentrations separate.
  search_identities as (
    select f.id as source_id, coalesce(preferred.id, f.id) as fragrance_id, f.name, f.brand
    from public.fragrances f
    left join public.fragrance_canonical_resolution_v1 r
      on r.source_fragrance_id = f.id and r.is_alias
    left join public.fragrances preferred
      on preferred.id = r.canonical_fragrance_id
      and (
        upper(btrim(coalesce(f.concentration, ''))) in ('', 'UNKNOWN')
        or upper(btrim(coalesce(preferred.concentration, ''))) in ('', 'UNKNOWN')
        or upper(btrim(f.concentration)) = upper(btrim(preferred.concentration))
      )
      and not exists (
        select 1 from public.fragrance_canonical_resolution_v1 next_alias
        where next_alias.source_fragrance_id = preferred.id and next_alias.is_alias
      )
  ),

  search_catalog as (
    select si.fragrance_id,
      array_agg(distinct si.name) as search_names,
      array_agg(distinct si.brand) as search_brands
    from search_identities si
    group by si.fragrance_id
  ),

  collection_state as (
    select distinct on (si.fragrance_id)
      si.fragrance_id,
      uc.status
    from public.user_collection uc
    join search_identities si on si.source_id = uc.fragrance_id
    where uc.user_id = p_user
    order by
      si.fragrance_id,
      case uc.status
        when 'signature' then 0
        when 'owned' then 1
        when 'liked' then 2
        when 'would_buy' then 3
        when 'maybe' then 4
        else 9
      end,
      uc.status
  ),
$new$),
        ('search_odara_v1', $old$  fragrance_base as (
    select
      c.fragrance_id,
      c.name,
      c.brand,
      c.family_key,
      coalesce(f.accords, '{}'::text[]) as accords,
      coalesce(f.notes, '{}'::text[]) as notes,
      coalesce(f.top_notes, '{}'::text[]) as top_notes,
      coalesce(f.heart_notes, '{}'::text[]) as heart_notes,
      coalesce(f.base_notes, '{}'::text[]) as base_notes,
      coalesce(ff1.character_tags, '{}'::text[]) as character_tags,
      cs.status as user_collection_status,
      coalesce(cs.status in ('owned','signature'), false) as is_in_collection
    from public.fragrance_catalog_canonical_v1 c
    join public.fragrances f
      on f.id = c.fragrance_id
    left join public.fragrance_features_v1 ff1
      on ff1.fragrance_id = c.fragrance_id
    left join collection_state cs
      on cs.fragrance_id = c.fragrance_id
  ),
$old$, $new$  fragrance_base as (
    select
      c.fragrance_id,
      f.name,
      f.brand,
      f.family_key,
      c.search_names,
      c.search_brands,
      coalesce(f.accords, '{}'::text[]) as accords,
      coalesce(f.notes, '{}'::text[]) as notes,
      coalesce(f.top_notes, '{}'::text[]) as top_notes,
      coalesce(f.heart_notes, '{}'::text[]) as heart_notes,
      coalesce(f.base_notes, '{}'::text[]) as base_notes,
      coalesce(ff1.character_tags, '{}'::text[]) as character_tags,
      cs.status as user_collection_status,
      coalesce(cs.status in ('owned','signature'), false) as is_in_collection
    from search_catalog c
    join public.fragrances f
      on f.id = c.fragrance_id
    left join public.fragrance_features_v1 ff1
      on ff1.fragrance_id = c.fragrance_id
    left join collection_state cs
      on cs.fragrance_id = c.fragrance_id
  ),
$new$),
        ('search_odara_v1', $old$  catalog_terms as (
    select
      lower(btrim(term.term)) as term,
      count(distinct c.fragrance_id) as fragrance_count,
      bool_or(cs.status in ('owned','signature')) as is_in_collection
    from public.fragrance_catalog_canonical_v1 c
    join public.fragrances f
      on f.id = c.fragrance_id
    left join collection_state cs
      on cs.fragrance_id = c.fragrance_id
    cross join lateral unnest(
      coalesce(f.accords, '{}'::text[])
      || coalesce(f.notes, '{}'::text[])
      || coalesce(f.top_notes, '{}'::text[])
      || coalesce(f.heart_notes, '{}'::text[])
      || coalesce(f.base_notes, '{}'::text[])
    ) as term(term)
    where term.term is not null
      and btrim(term.term) <> ''
    group by lower(btrim(term.term))
  ),
$old$, $new$  catalog_terms as (
    select
      lower(btrim(term.term)) as term,
      count(distinct c.fragrance_id) as fragrance_count,
      bool_or(cs.status in ('owned','signature')) as is_in_collection
    from search_catalog c
    join public.fragrances f
      on f.id = c.fragrance_id
    left join collection_state cs
      on cs.fragrance_id = c.fragrance_id
    cross join lateral unnest(
      coalesce(f.accords, '{}'::text[])
      || coalesce(f.notes, '{}'::text[])
      || coalesce(f.top_notes, '{}'::text[])
      || coalesce(f.heart_notes, '{}'::text[])
      || coalesce(f.base_notes, '{}'::text[])
    ) as term(term)
    where term.term is not null
      and btrim(term.term) <> ''
    group by lower(btrim(term.term))
  ),
$new$),
        ('search_odara_v1', $old$lower(fb.name) like '%' || t.token || '%'$old$, $new$exists (
           select 1 from unnest(fb.search_names) label(value)
           where lower(label.value) like '%' || t.token || '%'
         )$new$),
        ('search_odara_v1', $old$lower(fb.brand) like '%' || t.token || '%'$old$, $new$exists (
           select 1 from unnest(fb.search_brands) label(value)
           where lower(label.value) like '%' || t.token || '%'
         )$new$),
        ('get_fragrance_profile_v1', $old$select jsonb_array_elements_text(coalesce(te.provider_payload -> 'top_notes', '[]'::jsonb))$old$, $new$select note.value #>> '{}'
          from jsonb_array_elements(
            case when jsonb_typeof(te.provider_payload -> 'top_notes') = 'array'
              then te.provider_payload -> 'top_notes'
              else '[]'::jsonb
            end
          ) with ordinality as note(value, position)
          where jsonb_typeof(note.value) = 'string'
          order by note.position$new$),
        ('get_fragrance_profile_v1', $old$select jsonb_array_elements_text(coalesce(te.provider_payload -> 'heart_notes', '[]'::jsonb))$old$, $new$select note.value #>> '{}'
          from jsonb_array_elements(
            case when jsonb_typeof(te.provider_payload -> 'heart_notes') = 'array'
              then te.provider_payload -> 'heart_notes'
              else '[]'::jsonb
            end
          ) with ordinality as note(value, position)
          where jsonb_typeof(note.value) = 'string'
          order by note.position$new$),
        ('get_fragrance_profile_v1', $old$select jsonb_array_elements_text(coalesce(te.provider_payload -> 'base_notes', '[]'::jsonb))$old$, $new$select note.value #>> '{}'
          from jsonb_array_elements(
            case when jsonb_typeof(te.provider_payload -> 'base_notes') = 'array'
              then te.provider_payload -> 'base_notes'
              else '[]'::jsonb
            end
          ) with ordinality as note(value, position)
          where jsonb_typeof(note.value) = 'string'
          order by note.position$new$)
      ) AS patches(name, before_text, after_text)
      WHERE baseline.signature LIKE 'public.' || patches.name || '(%'
    LOOP
      IF strpos(updated, fragment.before_text) = 0 THEN
        RAISE EXCEPTION 'Expected source fragment missing: %', baseline.signature;
      END IF;
      updated := replace(updated, fragment.before_text, fragment.after_text);
    END LOOP;

    EXECUTE updated;
    IF pg_get_functiondef(target) IS DISTINCT FROM updated OR NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.oid = target AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
        AND p.proacl @> baseline.acl AND p.proacl <@ baseline.acl
    ) THEN
      RAISE EXCEPTION 'Unexpected rewrite or authorization change: %', baseline.signature;
    END IF;
  END LOOP;
END
$repair$;
