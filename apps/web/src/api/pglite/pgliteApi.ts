import type { SupabaseClient } from '@supabase/supabase-js';
import type { PipelineApi } from '../PipelineApi';
import { createSupabaseApi } from '../supabaseApi';
import type { PreviewDb } from './db';

/**
 * PipelineApi over the real SQL running in PGlite. It is not a second implementation: it is the
 * production adapter (`createSupabaseApi`) talking to a PostgREST-shaped shim, so every method in
 * `RPC_NAMES`, including the v0.3 ones, maps its arguments and errors exactly as it will against Supabase
 * (`P0001` + code → `ApiError`, `details` → `detail`, via `toApiError`). A function the SQL does not
 * define yet comes back as PostgREST's "function not found", which surfaces as `ApiError('unknown')`.
 *
 * Only `import type` from supabase-js: the preview bundle never loads it.
 */
export function pgliteRpcClient(db: PreviewDb, currentUser: () => string | null): SupabaseClient {
  const rpc = (name: string, args?: Record<string, unknown>) => db.rpc(currentUser(), name, args ?? {});
  const shim = { schema: (s: string) => {
    if (s !== 'api') throw new Error(`Pipeline preview exposes only schema "api" (asked for "${s}").`);
    return { rpc };
  }, rpc };
  return shim as unknown as SupabaseClient;
}

export interface SqlPreviewApi extends PipelineApi {
  readonly kind: 'sql-preview';
}

export function createPgliteApi(db: PreviewDb, currentUser: () => string | null): SqlPreviewApi {
  return { ...createSupabaseApi(pgliteRpcClient(db, currentUser)), kind: 'sql-preview' };
}
