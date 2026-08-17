-- Use the effective collection as the signed-in Today candidate universe.
--
-- Product-canonical UUIDs are not guaranteed to be public.fragrances IDs.
-- Ranking the effective collection's real representative fragrance row avoids
-- dropping valid owned scents when a legacy product mapping has no fragrance
-- row. Existing evidence gates, score weights, date variation, rotation, and
-- downstream contracts remain unchanged.

create or replace function public.get_todays_pick_with_alternates_v11(p_user uuid, p_temperature numeric DEFAULT NULL::numeric, p_context text DEFAULT 'daily'::text, p_brand text DEFAULT NULL::text, p_limit integer DEFAULT 5)
 RETURNS TABLE(fragrance_id uuid, name text, brand text, family_key text, identity_similarity numeric, weather_fit numeric, context_fit numeric, rotation_fit numeric, performance_fit numeric, family_normalizer numeric, dislike_penalty numeric, adjusted_score numeric, rank_position integer, reason text)
 LANGUAGE sql
 STABLE
AS $function$
with identity_seed as (
  select *
  from public.user_identity_seed_v3
  where user_id = p_user
),

family_sizes as (
  select
    family_key,
    count(*)::numeric as family_count
  from public.fragrances
  where family_key is not null
  group by family_key
),

owned_pool as (
  select
    fc.id as fragrance_id,
    fc.name,
    fc.brand,
    fc.family_key,

    (
      1 - (
        abs(coalesce(g.bright_dark, fc.bright_dark) - s.bright_dark) +
        abs(coalesce(g.dry_sweet, fc.dry_sweet) - s.dry_sweet) +
        abs(coalesce(g.clean_dirty, fc.clean_dirty) - s.clean_dirty) +
        abs(coalesce(g.natural_synthetic, fc.natural_synthetic) - s.natural_synthetic) +
        abs(coalesce(g.linear_evolutive, fc.linear_evolutive) - s.linear_evolutive) +
        abs(coalesce(g.intimate_projective, fc.intimate_projective) - s.intimate_projective) +
        abs(coalesce(g.smooth_textured, fc.smooth_textured) - s.smooth_textured) +
        abs(coalesce(g.familiar_avant, fc.familiar_avant) - s.familiar_avant)
      ) / 8
    ) as identity_similarity,

    public.get_weather_multiplier_v2(p_temperature, fc.family_key) as weather_fit,
    public.get_psychology_multiplier_v2(p_context, fc.family_key) as raw_context_fit,
    public.get_rotation_multiplier_v3(p_user, fc.id) as rotation_fit,
    ((coalesce(fc.longevity_score, 0.5) * 0.6) + (coalesce(fc.projection_score, 0.5) * 0.4)) as performance_fit,
    coalesce(1 / sqrt(fs.family_count), 1.0) as raw_family_normalizer,
    coalesce(
      public.get_dislike_penalty_v1(p_user, fc.id),
      0.0::numeric
    ) as dislike_penalty

  from public.user_collection_effective_items_v2 collection_item
  join public.fragrances fc
    on fc.id = collection_item.representative_fragrance_id
  left join public.fragrance_genome g
    on g.fragrance_id = fc.id
  cross join identity_seed s
  left join family_sizes fs
    on fs.family_key = fc.family_key
  where collection_item.user_id = p_user
    and collection_item.effective_status in ('signature','owned')
    and coalesce(collection_item.has_disliked, false) = false
    and (p_brand is null or fc.brand = p_brand)
    and coalesce(g.bright_dark, fc.bright_dark) is not null
    and coalesce(g.dry_sweet, fc.dry_sweet) is not null
    and coalesce(g.clean_dirty, fc.clean_dirty) is not null
    and coalesce(g.natural_synthetic, fc.natural_synthetic) is not null
    and coalesce(g.linear_evolutive, fc.linear_evolutive) is not null
    and coalesce(g.intimate_projective, fc.intimate_projective) is not null
    and coalesce(g.smooth_textured, fc.smooth_textured) is not null
    and coalesce(g.familiar_avant, fc.familiar_avant) is not null
),

scored as (
  select
    op.*,
    (0.95 + (op.raw_family_normalizer * 0.25)) as family_normalizer,

    least(
      1.40::numeric,
      greatest(
        0.50::numeric,
        op.raw_context_fit +

        case p_context
          when 'daily' then
            case
              when op.family_key = 'oud-amber' then 0.14
              when op.family_key = 'dark-leather' then 0.11
              when op.family_key = 'tobacco-boozy' then 0.10
              when op.family_key = 'sweet-gourmand' then 0.08
              when op.family_key = 'woody-clean' then 0.03
              when op.family_key = 'fresh-blue' then -0.02
              when op.family_key = 'citrus-cologne' then -0.05
              else 0
            end

          when 'work' then
            case
              when op.family_key = 'woody-clean' then 0.22
              when op.family_key = 'fresh-blue' then 0.16
              when op.family_key = 'citrus-cologne' then 0.12
              when op.family_key = 'sweet-gourmand' then 0.02
              when op.family_key = 'oud-amber' then -0.14
              when op.family_key = 'dark-leather' then -0.18
              when op.family_key = 'tobacco-boozy' then -0.18
              else 0
            end

          when 'hangout' then
            case
              when op.family_key = 'fresh-blue' then 0.14
              when op.family_key = 'citrus-cologne' then 0.12
              when op.family_key = 'sweet-gourmand' then 0.12
              when op.family_key = 'woody-clean' then 0.06
              when op.family_key = 'oud-amber' then -0.03
              when op.family_key = 'dark-leather' then -0.06
              when op.family_key = 'tobacco-boozy' then -0.05
              else 0
            end

          when 'date' then
            case
              when op.family_key = 'oud-amber' then 0.16
              when op.family_key = 'dark-leather' then 0.15
              when op.family_key = 'tobacco-boozy' then 0.15
              when op.family_key = 'sweet-gourmand' then 0.14
              when op.family_key = 'woody-clean' then 0.05
              when op.family_key = 'fresh-blue' then -0.02
              when op.family_key = 'citrus-cologne' then -0.04
              else 0
            end

          else 0
        end +

        case p_context
          when 'daily' then
            case
              when op.performance_fit between 0.58 and 0.86 then 0.03
              when op.performance_fit < 0.38 then -0.04
              else 0
            end

          when 'work' then
            case
              when op.performance_fit between 0.40 and 0.68 then 0.08
              when op.performance_fit > 0.82 then -0.08
              when op.performance_fit between 0.69 and 0.80 then 0.04
              else 0
            end

          when 'hangout' then
            case
              when op.performance_fit between 0.45 and 0.78 then 0.06
              when op.performance_fit > 0.85 then -0.05
              else 0
            end

          when 'date' then
            case
              when op.performance_fit between 0.55 and 0.84 then 0.07
              when op.performance_fit < 0.42 then -0.05
              when op.performance_fit > 0.92 then -0.02
              else 0
            end

          else 0
        end +

        case p_context
          when 'daily' then
            case
              when op.identity_similarity >= 0.92
                   and op.family_key in ('oud-amber','dark-leather','tobacco-boozy') then 0.04
              else 0
            end

          when 'work' then
            case
              when op.identity_similarity >= 0.88
                   and op.family_key in ('woody-clean','fresh-blue','citrus-cologne') then 0.05
              else 0
            end

          when 'hangout' then
            case
              when op.identity_similarity >= 0.86
                   and op.family_key in ('fresh-blue','citrus-cologne','sweet-gourmand') then 0.04
              else 0
            end

          when 'date' then
            case
              when op.identity_similarity >= 0.88
                   and op.family_key in ('oud-amber','dark-leather','tobacco-boozy','sweet-gourmand') then 0.05
              else 0
            end

          else 0
        end
      )
    ) as context_fit
  from owned_pool op
),

ranked as (
  select
    s.*,
    (
      case
        when p_context = 'daily' then
          (s.identity_similarity * 0.38) +
          (s.weather_fit * 0.18) +
          (s.context_fit * 0.22) +
          (s.rotation_fit * 0.10) +
          (s.performance_fit * 0.08) +
          (s.family_normalizer * 0.04)

        when p_context = 'work' then
          (s.identity_similarity * 0.28) +
          (s.weather_fit * 0.14) +
          (s.context_fit * 0.34) +
          (s.rotation_fit * 0.08) +
          (s.performance_fit * 0.12) +
          (s.family_normalizer * 0.04)

        when p_context = 'hangout' then
          (s.identity_similarity * 0.30) +
          (s.weather_fit * 0.14) +
          (s.context_fit * 0.28) +
          (s.rotation_fit * 0.08) +
          (s.performance_fit * 0.14) +
          (s.family_normalizer * 0.06)

        when p_context = 'date' then
          (s.identity_similarity * 0.32) +
          (s.weather_fit * 0.14) +
          (s.context_fit * 0.30) +
          (s.rotation_fit * 0.06) +
          (s.performance_fit * 0.14) +
          (s.family_normalizer * 0.04)

        else
          (s.identity_similarity * 0.36) +
          (s.weather_fit * 0.16) +
          (s.context_fit * 0.24) +
          (s.rotation_fit * 0.10) +
          (s.performance_fit * 0.10) +
          (s.family_normalizer * 0.04)
      end
      - s.dislike_penalty
    ) as adjusted_score
  from scored s
),

final_ranked as (
  select
    r.*,
    row_number() over (
      order by r.adjusted_score desc, r.name
    ) as rank_position
  from ranked r
)

select
  fragrance_id,
  name,
  brand,
  family_key,
  identity_similarity,
  weather_fit,
  context_fit,
  rotation_fit,
  performance_fit,
  family_normalizer,
  dislike_penalty,
  adjusted_score,
  rank_position,

  case
    when rank_position = 1 and p_context = 'daily' and family_key in ('oud-amber','dark-leather','tobacco-boozy') then
      'Best daily pick today — sits in your natural darker lane and wears like an easy signature.'
    when rank_position = 1 and p_context = 'daily' and family_key = 'woody-clean' then
      'Best daily pick today — familiar and easy while still feeling like you.'
    when rank_position = 1 and p_context = 'daily' then
      'Best daily pick today — lighter than your core dark lane, but still aligned.'

    when rank_position = 1 and p_context = 'work' and family_key = 'woody-clean' then
      'Best work pick today — polished, restrained, and easy to wear around people.'
    when rank_position = 1 and p_context = 'work' and family_key in ('fresh-blue','citrus-cologne') then
      'Best work pick today — clean, fresh, and work-safe with measured presence.'
    when rank_position = 1 and p_context = 'work' then
      'Best work pick today — the safest professional fit from your current pool.'

    when rank_position = 1 and p_context = 'hangout' and family_key in ('fresh-blue','citrus-cologne') then
      'Best hangout pick today — social, easy to like, and low-pressure.'
    when rank_position = 1 and p_context = 'hangout' and family_key = 'sweet-gourmand' then
      'Best hangout pick today — playful, inviting, and easy for people to enjoy.'
    when rank_position = 1 and p_context = 'hangout' then
      'Best hangout pick today — relaxed, wearable, and still interesting.'

    when rank_position = 1 and p_context = 'date' and family_key in ('oud-amber','dark-leather','tobacco-boozy') then
      'Best date pick today — deeper, more magnetic, and built to pull people closer.'
    when rank_position = 1 and p_context = 'date' and family_key = 'sweet-gourmand' then
      'Best date pick today — sweeter, richer, and more addictive in close range.'
    when rank_position = 1 and p_context = 'date' then
      'Best date pick today — attractive without feeling heavy or overdone.'

    when p_context = 'daily' and family_key in ('oud-amber','dark-leather','tobacco-boozy') then
      'Core-lane option — darker and more signature-leaning for you.'
    when p_context = 'daily' and family_key = 'woody-clean' then
      'Balanced daily option — easy, familiar, and still on-profile.'
    when p_context = 'daily' then
      'Lighter daily option — more reset than signature, but still usable.'

    when p_context = 'work' and family_key in ('woody-clean','fresh-blue','citrus-cologne') then
      'Professional option — cleaner, safer, and better behaved around others.'
    when p_context = 'work' then
      'Less ideal for work — stronger personality or presence than the safer lanes.'

    when p_context = 'hangout' and family_key in ('fresh-blue','citrus-cologne','sweet-gourmand') then
      'Social option — easier, friendlier, and more approachable.'
    when p_context = 'hangout' then
      'Moodier hangout option — more personality, less easygoing.'

    when p_context = 'date' and family_key in ('oud-amber','dark-leather','tobacco-boozy') then
      'Stronger date option — deeper, more textured, and more seductive.'
    when p_context = 'date' and family_key = 'sweet-gourmand' then
      'Sweeter date option — softer pull, but still romantic.'
    when p_context = 'date' and family_key = 'woody-clean' then
      'Cleaner date option — attractive without feeling heavy or overdone.'
    when p_context = 'date' then
      'Lighter date option — cleaner and safer than the darker lanes.'

    else
      'Strong fit for this setting.'
  end as reason

from final_ranked
where rank_position <= p_limit
order by rank_position;
$function$;

comment on function public.get_todays_pick_with_alternates_v11(uuid, numeric, text, text, integer)
  is 'Ranks the effective owned/signature Today collection by real representative fragrance IDs, with genome-first factual-axis fallback and an optional explicit brand filter. Liked-only rows remain preference evidence and are not wearable inventory.';

create or replace function public.get_alternates_for_card_v1(
  p_user uuid,
  p_fragrance_id uuid,
  p_context text DEFAULT 'daily'::text,
  p_temperature numeric DEFAULT NULL::numeric,
  p_brand text DEFAULT NULL::text,
  p_wear_date text DEFAULT NULL::text
)
RETURNS TABLE(
  bucket text,
  sort_order integer,
  fragrance_id uuid,
  name text,
  brand text,
  family text,
  reason text,
  preview jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_auth_user uuid;
begin
  v_auth_user := auth.uid();

  if not (
    auth.role() = 'service_role'
    or session_user = 'postgres'
    or (v_auth_user is not null and p_user = v_auth_user)
  ) then
    raise exception 'Access denied: p_user must match auth.uid() for alternates lookup.';
  end if;

  return query
  with anchor as (
    select
      f.id,
      f.name,
      f.brand,
      f.family_key,
      coalesce(g.bright_dark, 0.5) as bright_dark,
      coalesce(g.dry_sweet, 0.5) as dry_sweet,
      coalesce(g.clean_dirty, 0.5) as clean_dirty,
      coalesce(g.airy_dense, 0.5) as airy_dense,
      coalesce(g.fresh_warm, 0.5) as fresh_warm,
      coalesce(g.smooth_textured, 0.5) as smooth_textured,
      coalesce(g.natural_synthetic, 0.5) as natural_synthetic,
      coalesce(g.linear_evolutive, 0.5) as linear_evolutive,
      coalesce(g.intimate_projective, 0.5) as intimate_projective,
      coalesce(g.familiar_avant, 0.5) as familiar_avant,
      coalesce(g.crisp_creamy, 0.5) as crisp_creamy,
      coalesce(g.projection_score, 0.5) as projection_score,
      coalesce(g.longevity_score, 0.5) as longevity_score
    from public.fragrances f
    left join public.fragrance_genome g
      on g.fragrance_id = f.id
    where f.id = p_fragrance_id
  ),

  wardrobe as (
    select distinct on (lower(f.name), lower(f.brand))
      f.id,
      f.name,
      f.brand,
      f.family_key,
      f.notes,
      f.accords,
      collection_item.effective_status as status,
      coalesce(g.bright_dark, 0.5) as bright_dark,
      coalesce(g.dry_sweet, 0.5) as dry_sweet,
      coalesce(g.clean_dirty, 0.5) as clean_dirty,
      coalesce(g.airy_dense, 0.5) as airy_dense,
      coalesce(g.fresh_warm, 0.5) as fresh_warm,
      coalesce(g.smooth_textured, 0.5) as smooth_textured,
      coalesce(g.natural_synthetic, 0.5) as natural_synthetic,
      coalesce(g.linear_evolutive, 0.5) as linear_evolutive,
      coalesce(g.intimate_projective, 0.5) as intimate_projective,
      coalesce(g.familiar_avant, 0.5) as familiar_avant,
      coalesce(g.crisp_creamy, 0.5) as crisp_creamy,
      coalesce(g.projection_score, 0.5) as projection_score,
      coalesce(g.longevity_score, 0.5) as longevity_score
    from public.user_collection_effective_items_v2 collection_item
    join public.fragrances f
      on f.id = collection_item.representative_fragrance_id
    left join public.fragrance_genome g
      on g.fragrance_id = f.id
    where collection_item.user_id = p_user
      and collection_item.effective_status in ('signature','owned')
      and coalesce(collection_item.has_disliked, false) = false
      and f.id <> p_fragrance_id
      and (p_brand is null or f.brand = p_brand)
    order by
      lower(f.name),
      lower(f.brand),
      case when collection_item.effective_status = 'signature' then 0 else 1 end,
      f.id
  ),

  base as (
    select
      a.id as anchor_id,
      a.family_key as anchor_family,
      w.id as alt_fragrance_id,
      w.name as alt_name,
      w.brand as alt_brand,
      coalesce(w.family_key, 'unknown') as alt_family,
      w.notes as alt_notes,
      w.accords as alt_accords,

      1 - (
        abs(w.bright_dark - a.bright_dark) +
        abs(w.dry_sweet - a.dry_sweet) +
        abs(w.clean_dirty - a.clean_dirty) +
        abs(w.natural_synthetic - a.natural_synthetic) +
        abs(w.linear_evolutive - a.linear_evolutive) +
        abs(w.intimate_projective - a.intimate_projective) +
        abs(w.smooth_textured - a.smooth_textured) +
        abs(w.familiar_avant - a.familiar_avant)
      ) / 8.0 as structural_similarity,

      (
        abs(w.bright_dark - a.bright_dark) +
        abs(w.dry_sweet - a.dry_sweet) +
        abs(w.clean_dirty - a.clean_dirty) +
        abs(w.fresh_warm - a.fresh_warm)
      ) / 4.0 as contrast_distance,

      greatest(
        0::numeric,
        1 - (
          abs(w.projection_score - a.projection_score) +
          abs(w.longevity_score - a.longevity_score)
        ) / 2.0
      ) as performance_fit,

      case
        when coalesce(w.family_key, '') = coalesce(a.family_key, '') then 1
        else 0
      end as same_family
    from anchor a
    cross join wardrobe w
  ),

  safe_candidates as (
    select
      'safe'::text as out_bucket,
      1 as out_sort_order,
      b.alt_fragrance_id,
      b.alt_name,
      b.alt_brand,
      b.alt_family,
      (
        (b.structural_similarity * 0.62) +
        (b.performance_fit * 0.18) +
        case
          when b.same_family = 1 then 0.18
          when b.anchor_family in ('oud-amber','dark-leather','tobacco-boozy')
           and b.alt_family in ('oud-amber','dark-leather','tobacco-boozy') then 0.08
          when b.anchor_family = 'sweet-gourmand'
           and b.alt_family = 'sweet-gourmand' then 0.10
          else 0
        end
        - (b.contrast_distance * 0.22)
      ) as bucket_score,
      case
        when b.same_family = 1 then 'Safe pick — closest fit in the same lane.'
        when b.anchor_family in ('oud-amber','dark-leather','tobacco-boozy')
         and b.alt_family in ('oud-amber','dark-leather','tobacco-boozy') then 'Safe pick — richer fallback that still stays on-profile.'
        when b.anchor_family = 'sweet-gourmand'
         and b.alt_family = 'sweet-gourmand' then 'Safe pick — closest fit in the same lane.'
        else 'Safe pick — easy fallback that still stays on-profile.'
      end as out_reason,
      jsonb_build_object(
        'notes', coalesce(b.alt_notes, '{}'::text[]),
        'accords', coalesce(b.alt_accords, '{}'::text[])
      ) as out_preview
    from base b
  ),

  safe_pick as (
    select *
    from safe_candidates sc
    order by sc.bucket_score desc, sc.alt_name
    limit 1
  ),

  bridge_candidates as (
    select
      'bridge'::text as out_bucket,
      2 as out_sort_order,
      b.alt_fragrance_id,
      b.alt_name,
      b.alt_brand,
      b.alt_family,
      (
        (b.structural_similarity * 0.32) +
        (b.performance_fit * 0.14) +
        (greatest(0::numeric, 1 - abs(b.contrast_distance - 0.28) * 2.4) * 0.20) +
        case
          when b.anchor_family in ('oud-amber','dark-leather','tobacco-boozy')
           and b.alt_family in ('woody-clean','fresh-blue','citrus-cologne') then 0.20
          when b.anchor_family in ('oud-amber','dark-leather','tobacco-boozy')
           and b.alt_family = 'sweet-gourmand' then 0.10
          when b.anchor_family = 'sweet-gourmand'
           and b.alt_family in ('woody-clean','fresh-blue','citrus-cologne') then 0.18
          when b.anchor_family in ('fresh-blue','citrus-cologne','woody-clean')
           and b.alt_family in ('oud-amber','dark-leather','tobacco-boozy') then 0.16
          when b.alt_family <> b.anchor_family then 0.08
          else -0.06
        end
      ) as bucket_score,
      case
        when b.anchor_family in ('oud-amber','dark-leather','tobacco-boozy')
         and b.alt_family in ('woody-clean','fresh-blue','citrus-cologne') then 'Bridge pick — cleaner reset from your darker lane.'
        when b.anchor_family = 'sweet-gourmand'
         and b.alt_family in ('woody-clean','fresh-blue','citrus-cologne') then 'Bridge pick — fresher step out without losing the dessert core.'
        else 'Bridge pick — alternate lane that still fits cleanly.'
      end as out_reason,
      jsonb_build_object(
        'notes', coalesce(b.alt_notes, '{}'::text[]),
        'accords', coalesce(b.alt_accords, '{}'::text[])
      ) as out_preview
    from base b
    where not exists (
      select 1
      from safe_pick s
      where s.alt_fragrance_id = b.alt_fragrance_id
    )
  ),

  bridge_pool as (
    select *
    from bridge_candidates bc
    order by bc.bucket_score desc, bc.alt_name
    limit 4
  ),

  bridge_pick as (
    select *
    from bridge_pool bp
    order by md5(
      coalesce(p_wear_date, '') || '|bridge|' ||
      (select b.anchor_id::text from base b limit 1) || '|' ||
      bp.alt_fragrance_id::text
    )
    limit 1
  ),

  wild_candidates as (
    select
      'wild'::text as out_bucket,
      3 as out_sort_order,
      b.alt_fragrance_id,
      b.alt_name,
      b.alt_brand,
      b.alt_family,
      (
        (b.contrast_distance * 0.34) +
        (b.structural_similarity * 0.14) +
        (b.performance_fit * 0.10) +
        case
          when b.alt_family <> b.anchor_family then 0.20
          else -0.12
        end +
        case
          when b.anchor_family in ('oud-amber','dark-leather','tobacco-boozy')
           and b.alt_family in ('fresh-blue','citrus-cologne','woody-clean') then 0.12
          when b.anchor_family = 'sweet-gourmand'
           and b.alt_family in ('fresh-blue','citrus-cologne','woody-clean') then 0.10
          when b.alt_family in ('citrus-cologne','fresh-blue','dark-leather','oud-amber','sweet-gourmand') then 0.06
          else 0
        end
      ) as bucket_score,
      case
        when b.anchor_family in ('oud-amber','dark-leather','tobacco-boozy')
         and b.alt_family in ('fresh-blue','citrus-cologne') then 'Wild card — bright shock against your darker lane.'
        when b.anchor_family = 'sweet-gourmand'
         and b.alt_family in ('fresh-blue','citrus-cologne') then 'Wild card — brightest wearable shift from your sweeter lane.'
        else 'Wild card — most distinct wearable shift from your main lane.'
      end as out_reason,
      jsonb_build_object(
        'notes', coalesce(b.alt_notes, '{}'::text[]),
        'accords', coalesce(b.alt_accords, '{}'::text[])
      ) as out_preview
    from base b
    where not exists (
      select 1
      from safe_pick s
      where s.alt_fragrance_id = b.alt_fragrance_id
    )
      and not exists (
        select 1
        from bridge_pick br
        where br.alt_fragrance_id = b.alt_fragrance_id
      )
  ),

  wild_pool as (
    select *
    from wild_candidates wc
    order by wc.bucket_score desc, wc.alt_name
    limit 5
  ),

  wild_pick as (
    select *
    from wild_pool wp
    order by md5(
      coalesce(p_wear_date, '') || '|wild|' ||
      (select b.anchor_id::text from base b limit 1) || '|' ||
      wp.alt_fragrance_id::text
    )
    limit 1
  ),

  final_rows as (
    select
      sp.out_bucket as final_bucket,
      sp.out_sort_order as final_sort_order,
      sp.alt_fragrance_id as final_fragrance_id,
      sp.alt_name as final_name,
      sp.alt_brand as final_brand,
      sp.alt_family as final_family,
      sp.out_reason as final_reason,
      sp.out_preview as final_preview
    from safe_pick sp

    union all

    select
      bp.out_bucket,
      bp.out_sort_order,
      bp.alt_fragrance_id,
      bp.alt_name,
      bp.alt_brand,
      bp.alt_family,
      bp.out_reason,
      bp.out_preview
    from bridge_pick bp

    union all

    select
      wp.out_bucket,
      wp.out_sort_order,
      wp.alt_fragrance_id,
      wp.alt_name,
      wp.alt_brand,
      wp.alt_family,
      wp.out_reason,
      wp.out_preview
    from wild_pick wp
  )

  select
    fr.final_bucket,
    fr.final_sort_order,
    fr.final_fragrance_id,
    fr.final_name,
    fr.final_brand,
    fr.final_family,
    fr.final_reason,
    fr.final_preview
      || jsonb_build_object(
        'reason_chip_label', rc.reason_chip->>'reason_chip_label',
        'reason_chip_explanation', rc.reason_chip->>'reason_chip_explanation'
      ) as preview
  from final_rows fr
  cross join lateral (
    select public.get_main_reason_chip_v1(
      p_user,
      fr.final_fragrance_id,
      p_context,
      p_temperature,
      p_wear_date
    ) as reason_chip
  ) rc
  order by fr.final_sort_order;

end;
$function$;
