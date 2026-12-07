import type { PipelineApi } from './PipelineApi';
import type { AuthAdapter } from '../auth/AuthAdapter';
import type { PreviewControls } from './pglite/controls';
import { isSynthetic, runtimeBackendMode, type BackendMode } from './backendMode';

/**
 * Picks the backend from VITE_BACKEND (see backendMode.ts):
 *   supabase     the real service. Missing or unsafe env vars give a configuration problem screen;
 *                there is never a fallback to synthetic data.
 *   sql-preview  the real SQL in PGlite with synthetic data and several synthetic users (default for dev).
 *   local        the in-memory TypeScript backend with synthetic data.
 *
 * Every implementation is loaded with a dynamic import, and a supabase build replaces both synthetic
 * modules with a stub (vite.config.ts), so PGlite and the synthetic datasets never ship with production.
 */

export type { BackendMode } from './backendMode';

export interface Backend {
  /**
   * Data class, kept for existing UI checks: `local` means synthetic data (in-memory *or* sql-preview),
   * so the persistent synthetic-data notice shows for both. Prefer `synthetic` and `mode` in new code.
   */
  kind: 'local' | 'supabase';
  /** Which implementation is running. */
  mode: BackendMode;
  /** True for every synthetic backend: the UI must show the persistent synthetic-data notice. */
  synthetic: boolean;
  api: PipelineApi;
  auth: AuthAdapter;
  /** Synthetic backends only: wipe the synthetic dataset back to its seed. */
  reset?: () => void;
  /** sql-preview only: dev controls (act as, create user, advance time, reset). */
  preview?: PreviewControls;
}

export interface BackendProblem { kind: 'local' | 'supabase'; mode: BackendMode | null; problem: string }

/** The backend this build runs, or a configuration problem (an invalid VITE_BACKEND). */
export function selectedBackend(): BackendMode | { problem: string } {
  return runtimeBackendMode(import.meta.env.VITE_BACKEND as string | undefined, import.meta.env.DEV);
}

export async function loadBackend(): Promise<Backend | BackendProblem> {
  const sel = selectedBackend();
  if (typeof sel === 'object') return { kind: 'supabase', mode: null, problem: sel.problem };
  const mode = sel;

  if (mode === 'supabase') {
    const [{ getSupabase }, { createSupabaseApi }, { createSupabaseAuth }] = await Promise.all([
      import('./supabaseClient'), import('./supabaseApi'), import('../auth/supabaseAuth'),
    ]);
    const { client, problem } = getSupabase();
    if (!client) return { kind: 'supabase', mode, problem: problem ?? 'Supabase is not configured.' };
    return { kind: 'supabase', mode, synthetic: false, api: createSupabaseApi(client), auth: createSupabaseAuth(client) };
  }

  if (mode === 'sql-preview') {
    try {
      const { loadSqlPreviewBackend } = await import('./pglite/index');
      const p = await loadSqlPreviewBackend();
      return { kind: 'local', mode, synthetic: isSynthetic(mode), api: p.api, auth: p.auth, preview: p.preview, reset: () => { void p.preview.reset(); } };
    } catch (e) {
      return { kind: 'local', mode, problem: `The synthetic SQL preview could not start: ${(e as Error).message}` };
    }
  }

  const { loadLocalBackend } = await import('./localBackend');
  const l = loadLocalBackend();
  return { kind: 'local', mode, synthetic: true, api: l.api, auth: l.auth, reset: l.reset };
}
