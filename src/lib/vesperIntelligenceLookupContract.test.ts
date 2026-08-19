import { describe, expect, it } from 'vitest';

import { resolveOptionalIntelligenceLookup } from '../../supabase/functions/get-vesper-intelligence/lookup-contract';

describe('optional Vesper intelligence lookup contract', () => {
  it('reports a successful lookup with rows as available', () => {
    const rows = [{ fragrance_id: 'fragrance-1' }];

    expect(resolveOptionalIntelligenceLookup(rows, null)).toEqual({
      rows,
      intelligence_lookup_status: 'available',
      intelligence_lookup_error_code: null,
    });
  });

  it('distinguishes a valid empty lookup from an unavailable lookup', () => {
    expect(resolveOptionalIntelligenceLookup([], null)).toEqual({
      rows: [],
      intelligence_lookup_status: 'available',
      intelligence_lookup_error_code: null,
    });
  });

  it('fails closed with no rows and exposes only a safe database error code', () => {
    const result = resolveOptionalIntelligenceLookup(
      [{ fragrance_id: 'must-not-leak' }],
      {
        code: '57014',
        details: 'internal query details',
        message: 'canceling statement due to statement timeout',
        query: 'select secret_internal_sql()',
      },
    );

    expect(result).toEqual({
      rows: [],
      intelligence_lookup_status: 'unavailable',
      intelligence_lookup_error_code: '57014',
    });
    expect(JSON.stringify(result)).not.toContain('statement timeout');
    expect(JSON.stringify(result)).not.toContain('secret_internal_sql');
    expect(resolveOptionalIntelligenceLookup([], { code: 'unsafe-internal-code' }))
      .toMatchObject({ intelligence_lookup_error_code: null });
  });
});
