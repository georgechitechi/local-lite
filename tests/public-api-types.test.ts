import { describe, expectTypeOf, it } from 'vitest';
import type { ActionRecord } from '../src/actions/types.js';
import type { PreparedQuery, QueryBuilder } from '../src/core/query-builder.js';
import type { KVStoreRecord } from '../src/kv-store/types.js';
import type { SearchResult } from '../src/search/types.js';

describe('public API type defaults', () => {
  it('uses unknown for untyped data returned by generic APIs', () => {
    expectTypeOf<SearchResult['data']>().toEqualTypeOf<
      Record<string, unknown> | null | undefined
    >();
    expectTypeOf<KVStoreRecord['value']>().toEqualTypeOf<unknown>();
    expectTypeOf<ActionRecord['payload']>().toEqualTypeOf<unknown>();
    expectTypeOf<ActionRecord['result']>().toEqualTypeOf<
      unknown | null | undefined
    >();
    expectTypeOf<PreparedQuery['execute']>().returns.toEqualTypeOf<
      Promise<Record<string, unknown>[]>
    >();
    expectTypeOf<QueryBuilder['execute']>().returns.toEqualTypeOf<
      Promise<Record<string, unknown>[]>
    >();
  });
});
