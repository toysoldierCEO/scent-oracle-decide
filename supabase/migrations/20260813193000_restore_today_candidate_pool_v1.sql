-- Restore the full legitimate signed-in Today candidate pool.
--
-- A brand remains a filter only when p_brand is explicitly supplied. Missing
-- fragrance_genome rows fall back to the canonical fragrance axes already
-- stored on public.fragrances; no axis value is inferred or synthesized.
-- Existing score weights, date variation, rotation, and downstream contracts
-- remain unchanged.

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
    coalesce(fcm.canonical_fragrance_id, f.id) as fragrance_id,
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
    public.get_rotation_multiplier_v3(p_user, coalesce(fcm.canonical_fragrance_id, f.id)) as rotation_fit,
    ((coalesce(fc.longevity_score, 0.5) * 0.6) + (coalesce(fc.projection_score, 0.5) * 0.4)) as performance_fit,
    coalesce(1 / sqrt(fs.family_count), 1.0) as raw_family_normalizer,
    coalesce(
      public.get_dislike_penalty_v1(p_user, coalesce(fcm.canonical_fragrance_id, f.id)),
      0.0::numeric
    ) as dislike_penalty

  from public.user_collection uc
  join public.fragrances f
    on f.id = uc.fragrance_id
  left join public.fragrance_canonical_map fcm
    on f.match_key = fcm.match_key
  join public.fragrances fc
    on fc.id = coalesce(fcm.canonical_fragrance_id, f.id)
  left join public.fragrance_genome g
    on g.fragrance_id = fc.id
  cross join identity_seed s
  left join family_sizes fs
    on fs.family_key = fc.family_key
  where uc.user_id = p_user
    and uc.status in ('signature','owned','liked')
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
  is 'Ranks owned Today candidates with genome-first canonical-axis evidence fallback; an optional brand remains an explicit caller filter.';
