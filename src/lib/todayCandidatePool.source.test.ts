import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migrationPath = 'supabase/migrations/20260813193000_restore_today_candidate_pool_v1.sql';
const migration = existsSync(migrationPath) ? readFileSync(migrationPath, 'utf8') : '';
const effectiveCollectionMigrationPath = 'supabase/migrations/20260814113000_use_effective_today_collection_v1.sql';
const effectiveCollectionMigration = existsSync(effectiveCollectionMigrationPath)
  ? readFileSync(effectiveCollectionMigrationPath, 'utf8')
  : '';
const indexSource = readFileSync('src/pages/Index.tsx', 'utf8');
const oracleAccessSource = readFileSync('src/lib/oracle-access.ts', 'utf8');
const odaraScreenSource = readFileSync('src/pages/OdaraScreen.tsx', 'utf8');
const homeQueueMigration = readFileSync(
  'supabase/migrations/20260502223500_add_main_reason_chip_fields.sql',
  'utf8',
);
const activeLayerScorerMigration = readFileSync(
  'supabase/migrations/20260603060602_restore_direct_wild_functions_to_known_good_baseline.sql',
  'utf8',
);

describe('Today candidate-pool production wiring', () => {
  it('does not impose Alexandria on the ordinary signed-in Today request', () => {
    const start = indexSource.indexOf("reason: 'fetch_home_oracle'");
    const request = indexSource.slice(start, start + 900);

    expect(start).toBeGreaterThan(-1);
    expect(request).not.toContain("brand: 'Alexandria Fragrances'");
  });

  it('does not impose Alexandria when a signed-in skip refreshes Today', () => {
    const start = indexSource.indexOf('const handleSkip = useCallback');
    const handler = indexSource.slice(start, start + 1_400);

    expect(start).toBeGreaterThan(-1);
    expect(handler).not.toContain("brand: 'Alexandria Fragrances'");
  });

  it('keeps the brand parameter nullable so an explicit filter remains supported', () => {
    expect(oracleAccessSource).toContain('brand?: string | null;');
    expect(oracleAccessSource).toContain('p_brand: resolvedBrand');
    expect(oracleAccessSource).toContain('if (requestedBrand) return requestedBrand;');
  });

  it('keeps signed-in Today queue and alternate promotion cross-brand', () => {
    const queueStart = odaraScreenSource.indexOf("odaraSupabase.rpc('get_home_card_queue_v1'");
    const queueRequest = odaraScreenSource.slice(queueStart, queueStart + 500);
    const alternateStart = odaraScreenSource.indexOf("odaraSupabase.rpc('get_alternates_for_card_v1'");
    const alternateRequest = odaraScreenSource.slice(alternateStart, alternateStart + 500);

    expect(queueStart).toBeGreaterThan(-1);
    expect(alternateStart).toBeGreaterThan(-1);
    expect(queueRequest).toContain('p_brand: null');
    expect(alternateRequest).toContain('p_brand: null');
  });

  it('does not change the dated Layer v2 brand boundary', () => {
    const layerStart = odaraScreenSource.indexOf("odaraSupabase.rpc('get_layer_for_card_mode_v2'");
    const layerRequest = odaraScreenSource.slice(layerStart, layerStart + 600);

    expect(layerStart).toBeGreaterThan(-1);
    expect(layerRequest).toContain("p_brand: 'Alexandria Fragrances'");
  });

  it('uses genome-first canonical-axis fallback without inventing axis values', () => {
    expect(migration).toContain('left join public.fragrance_genome g');
    expect(migration).toContain('coalesce(g.bright_dark, fc.bright_dark)');
    expect(migration).toContain('coalesce(g.familiar_avant, fc.familiar_avant)');
    expect(migration).toContain('coalesce(g.bright_dark, fc.bright_dark) is not null');
    expect(migration).toContain('coalesce(g.familiar_avant, fc.familiar_avant) is not null');
    expect(migration).toMatch(/coalesce\(\s*public\.get_dislike_penalty_v1/);
    expect(migration).not.toContain('coalesce(g.bright_dark, fc.bright_dark, 0.5)');
  });

  it('preserves explicit brand filtering and existing score weights', () => {
    expect(migration).toContain('(p_brand is null or fc.brand = p_brand)');
    expect(migration).toContain('(s.identity_similarity * 0.38)');
    expect(migration).toContain('(s.weather_fit * 0.18)');
    expect(migration).toContain('(s.context_fit * 0.22)');
    expect(migration).toContain('(s.rotation_fit * 0.10)');
  });

  it('terminates the replacement function before the migration comment', () => {
    expect(migration).toContain('$function$;\n\ncomment on function');
    expect(effectiveCollectionMigration).toContain('$function$;\n\ncomment on function');
  });

  it('uses effective collection identities without treating product IDs as fragrance rows', () => {
    expect(effectiveCollectionMigration).toContain('from public.user_collection_effective_items_v2 collection_item');
    expect(effectiveCollectionMigration).toContain('on fc.id = collection_item.representative_fragrance_id');
    expect(effectiveCollectionMigration).toContain("collection_item.effective_status in ('signature','owned')");
    expect(effectiveCollectionMigration).toContain('coalesce(collection_item.has_disliked, false) = false');
    expect(effectiveCollectionMigration).not.toContain("collection_item.effective_status in ('signature','owned','liked')");
    expect(effectiveCollectionMigration).not.toContain('public.fragrance_canonical_map');
    expect(effectiveCollectionMigration).not.toContain('coalesce(fcm.canonical_fragrance_id, f.id)');
  });

  it('keeps liked-only rows out of wearable Today alternates', () => {
    const alternateFunctionStart = effectiveCollectionMigration.indexOf(
      'create or replace function public.get_alternates_for_card_v1',
    );
    const alternateFunction = effectiveCollectionMigration.slice(alternateFunctionStart);

    expect(alternateFunctionStart).toBeGreaterThan(-1);
    expect(alternateFunction).toContain('from public.user_collection_effective_items_v2 collection_item');
    expect(alternateFunction).toContain("collection_item.effective_status in ('signature','owned')");
    expect(alternateFunction).toContain('coalesce(collection_item.has_disliked, false) = false');
    expect(alternateFunction).not.toContain("'liked'");
  });

  it('keeps the Home queue and active Layer scorer possession-scoped', () => {
    const queueStart = homeQueueMigration.indexOf('CREATE OR REPLACE FUNCTION public.get_home_card_queue_v1');
    const queueEnd = homeQueueMigration.indexOf('CREATE OR REPLACE FUNCTION public.get_alternates_for_card_v1');
    const queueFunction = homeQueueMigration.slice(queueStart, queueEnd);
    const layerWardrobeStart = activeLayerScorerMigration.indexOf('wardrobe as (');
    const layerWardrobeEnd = activeLayerScorerMigration.indexOf('wardrobe_enriched as (');
    const layerWardrobe = activeLayerScorerMigration.slice(layerWardrobeStart, layerWardrobeEnd);

    expect(queueStart).toBeGreaterThan(-1);
    expect(queueFunction).toContain("uc.status in ('signature', 'owned')");
    expect(queueFunction).not.toContain("uc.status in ('signature', 'owned', 'liked')");

    expect(layerWardrobeStart).toBeGreaterThan(-1);
    expect(layerWardrobe).toContain("ucei.effective_status in ('signature', 'owned')");
    expect(layerWardrobe).toContain('coalesce(ucei.has_disliked, false) = false');
    expect(layerWardrobe).not.toContain("'liked'");
  });

  it('preserves evidence degradation, explicit brand filtering, and score weights', () => {
    expect(effectiveCollectionMigration).toContain('left join public.fragrance_genome g');
    expect(effectiveCollectionMigration).toContain('coalesce(g.bright_dark, fc.bright_dark)');
    expect(effectiveCollectionMigration).toContain('(p_brand is null or fc.brand = p_brand)');
    expect(effectiveCollectionMigration).toContain('(s.identity_similarity * 0.38)');
    expect(effectiveCollectionMigration).toContain('(s.rotation_fit * 0.10)');
    expect(effectiveCollectionMigration).not.toContain('coalesce(g.bright_dark, fc.bright_dark, 0.5)');
  });

  it('does not modify layer, planner, or memory contracts', () => {
    expect(migration).not.toContain('get_layer_for_card_mode_v2');
    expect(migration).not.toContain('weekly_planner');
    expect(migration).not.toContain('daily_layer_wear_memory_v1');
    expect(migration).not.toContain('layer_recommendation_feedback_v1');
    expect(migration).not.toContain('insert into');
    expect(migration).not.toContain('update public.');
    expect(migration).not.toContain('delete from');
    expect(effectiveCollectionMigration).not.toContain('get_layer_for_card_mode_v2');
    expect(effectiveCollectionMigration).not.toContain('weekly_planner');
    expect(effectiveCollectionMigration).not.toContain('daily_layer_wear_memory_v1');
    expect(effectiveCollectionMigration).not.toContain('layer_recommendation_feedback_v1');
    expect(effectiveCollectionMigration).not.toContain('insert into');
    expect(effectiveCollectionMigration).not.toContain('update public.');
    expect(effectiveCollectionMigration).not.toContain('delete from');
  });
});
