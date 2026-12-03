-- Keep historical enrichment records, but do not reintroduce conflicting old
-- provider evidence once an exact official conflict-reconciliation record
-- is approved and matches the canonical note list and source URL.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE target regprocedure := 'public.refresh_fragrance_performance_features_v1(uuid)'::regprocedure; original text; revised text;
  needle text := $old$        and te.status in ('enriched', 'already_enriched', 'skipped_existing_good_data')$old$;
  replacement text := $new$        and te.status in ('enriched', 'already_enriched', 'skipped_existing_good_data')
        and not exists (
          select 1
          from public.fragrance_official_source_evidence_registry_v1 r
          where r.fragrance_id = tf.fragrance_id
            and r.evidence_status = 'active'
            and r.review_status in ('approved_for_dry_run','dry_run_passed','patched','audit_recorded')
            and r.source_type = 'official_brand'
            and r.identity_match_status = 'exact'
            and r.recommended_helper = 'manual_conflict_reconciliation_required'
            and r.comparison_status in ('mismatch','overlaps_but_not_subset')
            and r.source_url = tf.source_url
            and tf.notes = array(
              select public.normalize_fragrance_profile_display_note_label_v1(x)
              from unnest(r.official_notes) with ordinality v(x,ord)
              order by ord
            )
            and te.source_url is distinct from r.source_url
        )$new$;
BEGIN
  original:=pg_get_functiondef(target);
  IF md5(original)<>'069f7680f9d770cb5f8975152419e98b' THEN RAISE EXCEPTION 'Refresh function drifted'; END IF;
  IF length(original)-length(replace(original,needle,''))<>length(needle) THEN RAISE EXCEPTION 'Unexpected enrichment source structure'; END IF;
  revised:=replace(original,needle,replacement);
  EXECUTE revised;
END
$repair$;
