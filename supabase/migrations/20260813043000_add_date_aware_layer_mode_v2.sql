begin;

create or replace function private.pick_layer_mode_candidate_by_date_v1(
  p_user uuid,
  p_fragrance_id uuid,
  p_mode text default 'balance'::text,
  p_context text default 'daily'::text,
  p_temperature numeric default null::numeric,
  p_brand text default null::text,
  p_wear_date text default null::text,
  p_exclude_fragrance_ids uuid[] default '{}'::uuid[],
  p_distinct_from_fragrance_id uuid default null::uuid
)
returns table(
  anchor_fragrance_id uuid,
  layer_fragrance_id uuid,
  layer_name text,
  layer_brand text,
  layer_family text,
  layer_score numeric,
  requested_mode text,
  ratio_hint text,
  application_style text,
  placement_hint text,
  spray_guidance text,
  reason text,
  why_it_works text
)
language sql
stable
security definer
set search_path = ''
as $function$
with normalized as (
  select
    lower(coalesce(nullif(p_mode, ''), 'balance')) as mode_key,
    coalesce(nullif(p_wear_date, '')::date, current_date) as wear_date
),
scored as (
  select scores.*
  from private.get_layer_mode_candidate_scores_v1(
    p_user,
    p_fragrance_id,
    p_mode,
    p_context,
    p_temperature,
    p_brand,
    p_wear_date,
    p_exclude_fragrance_ids,
    p_distinct_from_fragrance_id
  ) as scores
  where not scores.layer_dominates_anchor
),
patterned as (
  select
    scored.*,
    public.resolve_layer_spray_pattern_v1(
      scored.anchor_fragrance_id,
      scored.layer_fragrance_id,
      p_context,
      p_mode
    ) as spray_pattern
  from scored
),
eligible as (
  select patterned.*
  from patterned
  where coalesce((patterned.spray_pattern->>'is_layer_allowed')::boolean, true)
),
preferred_ranked as (
  select
    eligible.*,
    row_number() over (
      order by
        eligible.final_score desc,
        eligible.shared_accord_count desc,
        eligible.shared_note_count desc,
        eligible.layer_name asc,
        eligible.layer_fragrance_id
    ) as candidate_rank,
    count(*) over () as candidate_count
  from eligible
  where eligible.quality_floor_met
),
rotated_preferred as (
  select preferred_ranked.*
  from preferred_ranked
  cross join normalized
  where preferred_ranked.candidate_rank = (
    mod(
      abs((normalized.wear_date - date '2000-01-01')::bigint),
      preferred_ranked.candidate_count
    ) + 1
  )
),
fallback as (
  select eligible.*
  from eligible
  order by
    eligible.final_score desc,
    eligible.shared_accord_count desc,
    eligible.shared_note_count desc,
    eligible.layer_name asc,
    eligible.layer_fragrance_id
  limit 1
),
chosen as (
  select rotated_preferred.*
  from rotated_preferred
  union all
  select fallback.*,
    null::bigint as candidate_rank,
    null::bigint as candidate_count
  from fallback
  where not exists (select 1 from rotated_preferred)
  limit 1
)
select
  chosen.anchor_fragrance_id,
  chosen.layer_fragrance_id,
  chosen.layer_name,
  chosen.layer_brand,
  chosen.layer_family,
  chosen.final_score as layer_score,
  normalized.mode_key as requested_mode,
  coalesce(chosen.spray_pattern->>'spray_ratio', '2:1') as ratio_hint,
  coalesce(chosen.spray_pattern->>'name', 'Anchor Halo') as application_style,
  coalesce(
    chosen.spray_pattern->>'placement',
    chosen.layer_name || ': use the resolved spray pattern to keep the anchor in front.'
  ) as placement_hint,
  (
    coalesce(chosen.spray_pattern->>'name', 'Anchor Halo')
    || ' - '
    || coalesce(chosen.spray_pattern->>'spray_ratio', '2:1')
    || '. '
    || coalesce(chosen.spray_pattern->>'trail', 'Anchor leads.')
  ) as spray_guidance,
  case
    when normalized.mode_key = 'wild'
      and p_distinct_from_fragrance_id is not null
      and chosen.layer_fragrance_id = p_distinct_from_fragrance_id
      then 'Wild fallback kept this scent because every safer contrast option fell below quality or crossed the clash threshold. The placement shifts the effect into controlled tension instead of softening.'
    else coalesce(
      chosen.spray_pattern->>'user_description',
      'Use the resolved spray pattern to keep the main scent in front.'
    )
  end as reason,
  case
    when normalized.mode_key = 'wild'
      and p_distinct_from_fragrance_id is not null
      and chosen.layer_fragrance_id = p_distinct_from_fragrance_id
      then 'The same scent is only reused here because no better Wild option cleared the safety floor; the split placement changes the tension and trail so it does not behave like Smooth.'
    else coalesce(
      chosen.spray_pattern->>'why_it_works',
      'The main scent stays in front while the layer supports the edges.'
    )
  end as why_it_works
from chosen
cross join normalized;
$function$;

revoke all on function private.pick_layer_mode_candidate_by_date_v1(
  uuid, uuid, text, text, numeric, text, text, uuid[], uuid
) from public, anon, authenticated;

create or replace function public.get_layer_for_card_mode_v2(
  p_user uuid,
  p_fragrance_id uuid,
  p_mode text default 'balance'::text,
  p_context text default 'daily'::text,
  p_temperature numeric default null::numeric,
  p_brand text default null::text,
  p_wear_date text default null::text,
  p_exclude_fragrance_ids uuid[] default '{}'::uuid[]
)
returns table(
  anchor_fragrance_id uuid,
  layer_fragrance_id uuid,
  layer_name text,
  layer_brand text,
  layer_family text,
  layer_score numeric,
  requested_mode text,
  ratio_hint text,
  application_style text,
  placement_hint text,
  spray_guidance text,
  reason text,
  why_it_works text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_auth_user uuid := auth.uid();
  v_mode text := lower(coalesce(nullif(p_mode, ''), 'balance'));
  v_guest_preview_user constant uuid := '330006e3-331c-4451-a321-d0e6f3ba454c'::uuid;
  v_smooth_layer_id uuid := null;
begin
  if not (
    auth.role() = 'service_role'
    or session_user = 'postgres'
    or (v_auth_user is not null and p_user = v_auth_user)
    or ((auth.role() = 'anon' or v_auth_user is null) and p_user = v_guest_preview_user)
  ) then
    raise exception 'Access denied: p_user must match auth.uid() for dated mood layer lookup.';
  end if;

  if v_mode = 'wild' then
    select candidate.layer_fragrance_id
    into v_smooth_layer_id
    from private.pick_layer_mode_candidate_by_date_v1(
      p_user,
      p_fragrance_id,
      'smooth',
      p_context,
      p_temperature,
      p_brand,
      p_wear_date,
      p_exclude_fragrance_ids,
      null
    ) as candidate
    limit 1;
  end if;

  return query
  select candidate.*
  from private.pick_layer_mode_candidate_by_date_v1(
    p_user,
    p_fragrance_id,
    v_mode,
    p_context,
    p_temperature,
    p_brand,
    p_wear_date,
    p_exclude_fragrance_ids,
    v_smooth_layer_id
  ) as candidate
  limit 1;
end;
$function$;

comment on function public.get_layer_for_card_mode_v2(
  uuid, uuid, text, text, numeric, text, text, uuid[]
) is
  'Returns one owned, eligible layer companion for a dated card/mode. It preserves existing scores and quality floors, then rotates deterministically by local wear date within the qualifying pool.';

revoke all on function public.get_layer_for_card_mode_v2(
  uuid, uuid, text, text, numeric, text, text, uuid[]
) from public, anon, authenticated;

grant execute on function public.get_layer_for_card_mode_v2(
  uuid, uuid, text, text, numeric, text, text, uuid[]
) to anon, authenticated, service_role;

commit;
