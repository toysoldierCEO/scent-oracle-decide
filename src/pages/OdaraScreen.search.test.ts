import { readFileSync } from 'node:fs';
import { transpile } from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync('src/pages/OdaraScreen.tsx', 'utf8');
const start = source.indexOf('const runFragranceSearch = useCallback(');
const end = source.indexOf('\n\n  useEffect', start);
const code = transpile(source.slice(start, end));

function search(data: unknown, error: unknown = null, guest = false) {
  const rpc = vi.fn().mockResolvedValue({ data, error });
  const fallback = vi.fn().mockResolvedValue([{ id: 'raw-alias' }]);
  const bindings = {
    useCallback: (fn: unknown) => fn,
    isGuestMode: guest,
    userId: guest ? null : 'fixture-user',
    searchRpcAvailableRef: { current: true },
    normalizeOdaraSearchQuery: (query: string) => query.trim(),
    odaraSupabase: { rpc },
    normalizeOdaraSearchFragranceResult: (row: unknown) => row,
    runFallbackFragranceSearch: fallback,
    mergeOdaraSearchResults: (_query: string, primary: unknown[], raw: unknown[]) => [...primary, ...raw],
  };
  const run = new Function(...Object.keys(bindings), code + '\nreturn runFragranceSearch;')(...Object.values(bindings));
  return {run,rpc,fallback};
}

describe('signed-in canonical search display', () => {
  it('keeps the backend identity and rank for an alias query without merging raw rows', async () => {
    const rows = [
      {section_key:'fragrances',fragrance_id:'reviewed-canonical',title:'Canonical title'},
      {section_key:'fragrances',fragrance_id:'distinct-edt',title:'Distinct EDT'},
      {section_key:'notes_accords',fragrance_id:'not-a-result'},
    ];
    const s = search(rows);
    await expect(s.run('Alias title')).resolves.toEqual(rows.slice(0,2));
    expect(s.fallback).not.toHaveBeenCalled();
  });

  it('does not fill a genuine empty response with unreviewed catalog results', async () => {
    const s = search([]);
    await expect(s.run('no findings')).resolves.toEqual([]);
    expect(s.fallback).not.toHaveBeenCalled();
  });

  it('keeps the existing fallback when the signed-in request fails or for a guest', async () => {
    for (const s of [search(null,{code:'network'}),search(null,null,true)]) {
      await expect(s.run('some fragrance')).resolves.toEqual([{id:'raw-alias'}]);
      expect(s.fallback).toHaveBeenCalledTimes(1);
    }
  });
});
