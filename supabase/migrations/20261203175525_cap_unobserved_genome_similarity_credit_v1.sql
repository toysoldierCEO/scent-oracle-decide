-- Cap positive similarity credit for unobserved genome axes.
-- 0.5 is a conservative scoring ceiling, not an imputed sensory measurement.
-- Preserve dominance, spray policy, eligibility, weights, floors and function ACL.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE
  target regprocedure := 'private.get_layer_mode_candidate_scores_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)'::regprocedure;
  original text;
  revised text;
BEGIN
  original := pg_get_functiondef(target);
  IF md5(original) <> '0b15d6bb04698fa405b43d2166a77bbe' THEN RAISE EXCEPTION 'Shared scorer definition drifted; abort'; END IF;
  revised := original;
  IF length(revised)-length(replace(revised,$old0$    coalesce(g.bright_dark, 0.5) as bright_dark,$old0$,'')) <> 2*length($old0$    coalesce(g.bright_dark, 0.5) as bright_dark,$old0$) THEN RAISE EXCEPTION 'Unexpected source match 1'; END IF;
  revised := replace(revised,$old0$    coalesce(g.bright_dark, 0.5) as bright_dark,$old0$,$new0$    coalesce(g.bright_dark, 0.5) as bright_dark,
    g.bright_dark is not null as bright_dark_known,$new0$);
  IF length(revised)-length(replace(revised,$old1$    coalesce(g.dry_sweet, 0.5) as dry_sweet,$old1$,'')) <> 2*length($old1$    coalesce(g.dry_sweet, 0.5) as dry_sweet,$old1$) THEN RAISE EXCEPTION 'Unexpected source match 2'; END IF;
  revised := replace(revised,$old1$    coalesce(g.dry_sweet, 0.5) as dry_sweet,$old1$,$new1$    coalesce(g.dry_sweet, 0.5) as dry_sweet,
    g.dry_sweet is not null as dry_sweet_known,$new1$);
  IF length(revised)-length(replace(revised,$old2$    coalesce(g.clean_dirty, 0.5) as clean_dirty,$old2$,'')) <> 2*length($old2$    coalesce(g.clean_dirty, 0.5) as clean_dirty,$old2$) THEN RAISE EXCEPTION 'Unexpected source match 3'; END IF;
  revised := replace(revised,$old2$    coalesce(g.clean_dirty, 0.5) as clean_dirty,$old2$,$new2$    coalesce(g.clean_dirty, 0.5) as clean_dirty,
    g.clean_dirty is not null as clean_dirty_known,$new2$);
  IF length(revised)-length(replace(revised,$old3$    coalesce(g.natural_synthetic, 0.5) as natural_synthetic,$old3$,'')) <> 2*length($old3$    coalesce(g.natural_synthetic, 0.5) as natural_synthetic,$old3$) THEN RAISE EXCEPTION 'Unexpected source match 4'; END IF;
  revised := replace(revised,$old3$    coalesce(g.natural_synthetic, 0.5) as natural_synthetic,$old3$,$new3$    coalesce(g.natural_synthetic, 0.5) as natural_synthetic,
    g.natural_synthetic is not null as natural_synthetic_known,$new3$);
  IF length(revised)-length(replace(revised,$old4$    coalesce(g.linear_evolutive, 0.5) as linear_evolutive,$old4$,'')) <> 2*length($old4$    coalesce(g.linear_evolutive, 0.5) as linear_evolutive,$old4$) THEN RAISE EXCEPTION 'Unexpected source match 5'; END IF;
  revised := replace(revised,$old4$    coalesce(g.linear_evolutive, 0.5) as linear_evolutive,$old4$,$new4$    coalesce(g.linear_evolutive, 0.5) as linear_evolutive,
    g.linear_evolutive is not null as linear_evolutive_known,$new4$);
  IF length(revised)-length(replace(revised,$old5$    coalesce(g.intimate_projective, 0.5) as intimate_projective,$old5$,'')) <> 2*length($old5$    coalesce(g.intimate_projective, 0.5) as intimate_projective,$old5$) THEN RAISE EXCEPTION 'Unexpected source match 6'; END IF;
  revised := replace(revised,$old5$    coalesce(g.intimate_projective, 0.5) as intimate_projective,$old5$,$new5$    coalesce(g.intimate_projective, 0.5) as intimate_projective,
    g.intimate_projective is not null as intimate_projective_known,$new5$);
  IF length(revised)-length(replace(revised,$old6$    coalesce(g.smooth_textured, 0.5) as smooth_textured,$old6$,'')) <> 2*length($old6$    coalesce(g.smooth_textured, 0.5) as smooth_textured,$old6$) THEN RAISE EXCEPTION 'Unexpected source match 7'; END IF;
  revised := replace(revised,$old6$    coalesce(g.smooth_textured, 0.5) as smooth_textured,$old6$,$new6$    coalesce(g.smooth_textured, 0.5) as smooth_textured,
    g.smooth_textured is not null as smooth_textured_known,$new6$);
  IF length(revised)-length(replace(revised,$old7$    coalesce(g.familiar_avant, 0.5) as familiar_avant,$old7$,'')) <> 2*length($old7$    coalesce(g.familiar_avant, 0.5) as familiar_avant,$old7$) THEN RAISE EXCEPTION 'Unexpected source match 8'; END IF;
  revised := replace(revised,$old7$    coalesce(g.familiar_avant, 0.5) as familiar_avant,$old7$,$new7$    coalesce(g.familiar_avant, 0.5) as familiar_avant,
    g.familiar_avant is not null as familiar_avant_known,$new7$);
  IF length(revised)-length(replace(revised,$old8$    coalesce(g.projection_score, 0.5) as projection_score,$old8$,'')) <> 2*length($old8$    coalesce(g.projection_score, 0.5) as projection_score,$old8$) THEN RAISE EXCEPTION 'Unexpected source match 9'; END IF;
  revised := replace(revised,$old8$    coalesce(g.projection_score, 0.5) as projection_score,$old8$,$new8$    coalesce(g.projection_score, 0.5) as projection_score,
    g.projection_score is not null as projection_score_known,$new8$);
  IF length(revised)-length(replace(revised,$old9$    coalesce(g.longevity_score, 0.5) as longevity_score,$old9$,'')) <> 2*length($old9$    coalesce(g.longevity_score, 0.5) as longevity_score,$old9$) THEN RAISE EXCEPTION 'Unexpected source match 10'; END IF;
  revised := replace(revised,$old9$    coalesce(g.longevity_score, 0.5) as longevity_score,$old9$,$new9$    coalesce(g.longevity_score, 0.5) as longevity_score,
    g.longevity_score is not null as longevity_score_known,$new9$);
  IF length(revised)-length(replace(revised,$old10$    1 - (
      abs(w.bright_dark - a.bright_dark) +
      abs(w.dry_sweet - a.dry_sweet) +
      abs(w.clean_dirty - a.clean_dirty) +
      abs(w.natural_synthetic - a.natural_synthetic) +
      abs(w.linear_evolutive - a.linear_evolutive) +
      abs(w.intimate_projective - a.intimate_projective) +
      abs(w.smooth_textured - a.smooth_textured) +
      abs(w.familiar_avant - a.familiar_avant)
    ) / 8.0$old10$,'')) <> 1*length($old10$    1 - (
      abs(w.bright_dark - a.bright_dark) +
      abs(w.dry_sweet - a.dry_sweet) +
      abs(w.clean_dirty - a.clean_dirty) +
      abs(w.natural_synthetic - a.natural_synthetic) +
      abs(w.linear_evolutive - a.linear_evolutive) +
      abs(w.intimate_projective - a.intimate_projective) +
      abs(w.smooth_textured - a.smooth_textured) +
      abs(w.familiar_avant - a.familiar_avant)
    ) / 8.0$old10$) THEN RAISE EXCEPTION 'Unexpected source match 11'; END IF;
  revised := replace(revised,$old10$    1 - (
      abs(w.bright_dark - a.bright_dark) +
      abs(w.dry_sweet - a.dry_sweet) +
      abs(w.clean_dirty - a.clean_dirty) +
      abs(w.natural_synthetic - a.natural_synthetic) +
      abs(w.linear_evolutive - a.linear_evolutive) +
      abs(w.intimate_projective - a.intimate_projective) +
      abs(w.smooth_textured - a.smooth_textured) +
      abs(w.familiar_avant - a.familiar_avant)
    ) / 8.0$old10$,$new10$    (
      case when w.bright_dark_known and a.bright_dark_known then 1-abs(w.bright_dark-a.bright_dark) else least(0.5,1-abs(w.bright_dark-a.bright_dark)) end +
      case when w.dry_sweet_known and a.dry_sweet_known then 1-abs(w.dry_sweet-a.dry_sweet) else least(0.5,1-abs(w.dry_sweet-a.dry_sweet)) end +
      case when w.clean_dirty_known and a.clean_dirty_known then 1-abs(w.clean_dirty-a.clean_dirty) else least(0.5,1-abs(w.clean_dirty-a.clean_dirty)) end +
      case when w.natural_synthetic_known and a.natural_synthetic_known then 1-abs(w.natural_synthetic-a.natural_synthetic) else least(0.5,1-abs(w.natural_synthetic-a.natural_synthetic)) end +
      case when w.linear_evolutive_known and a.linear_evolutive_known then 1-abs(w.linear_evolutive-a.linear_evolutive) else least(0.5,1-abs(w.linear_evolutive-a.linear_evolutive)) end +
      case when w.intimate_projective_known and a.intimate_projective_known then 1-abs(w.intimate_projective-a.intimate_projective) else least(0.5,1-abs(w.intimate_projective-a.intimate_projective)) end +
      case when w.smooth_textured_known and a.smooth_textured_known then 1-abs(w.smooth_textured-a.smooth_textured) else least(0.5,1-abs(w.smooth_textured-a.smooth_textured)) end +
      case when w.familiar_avant_known and a.familiar_avant_known then 1-abs(w.familiar_avant-a.familiar_avant) else least(0.5,1-abs(w.familiar_avant-a.familiar_avant)) end
    ) / 8.0$new10$);
  IF length(revised)-length(replace(revised,$old11$    greatest(
      0::numeric,
      least(
        1::numeric,
        1 - (
          (abs(w.projection_score - a.projection_score) * 0.55) +
          (abs(w.longevity_score - a.longevity_score) * 0.45)
        )
      )
    )$old11$,'')) <> 1*length($old11$    greatest(
      0::numeric,
      least(
        1::numeric,
        1 - (
          (abs(w.projection_score - a.projection_score) * 0.55) +
          (abs(w.longevity_score - a.longevity_score) * 0.45)
        )
      )
    )$old11$) THEN RAISE EXCEPTION 'Unexpected source match 12'; END IF;
  revised := replace(revised,$old11$    greatest(
      0::numeric,
      least(
        1::numeric,
        1 - (
          (abs(w.projection_score - a.projection_score) * 0.55) +
          (abs(w.longevity_score - a.longevity_score) * 0.45)
        )
      )
    )$old11$,$new11$    greatest(0::numeric, least(1::numeric,
      (case when w.projection_score_known and a.projection_score_known then 1-abs(w.projection_score-a.projection_score) else least(0.5,1-abs(w.projection_score-a.projection_score)) end)*0.55 +
      (case when w.longevity_score_known and a.longevity_score_known then 1-abs(w.longevity_score-a.longevity_score) else least(0.5,1-abs(w.longevity_score-a.longevity_score)) end)*0.45
    ))$new11$);
  EXECUTE revised;
END
$repair$;
