/**
 * Backend selection and the production-safety rules, as pure functions (no Vite, no DOM) so both
 * vite.config.ts and the runtime use the same logic, and it is unit-tested (backendMode.test.ts).
 *
 *   supabase      the real service (Pipeline V1 project; needs VITE_SUPABASE_URL + publishable key)
 *   sql-preview   the real SQL in PGlite with synthetic data (default for `npm run dev`)
 *   local         the in-memory TypeScript backend with synthetic data (fast tests, fallback)
 *
 * Synthetic data must never be used silently in a production build.
 */

export type BackendMode = 'supabase' | 'sql-preview' | 'local';
export const BACKEND_MODES: readonly BackendMode[] = ['supabase', 'sql-preview', 'local'];

export const isSynthetic = (m: BackendMode) => m !== 'supabase';

export function parseBackendMode(raw: string | undefined | null): BackendMode | null | 'invalid' {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v) return null;
  return (BACKEND_MODES as readonly string[]).includes(v) ? (v as BackendMode) : 'invalid';
}

export interface BuildEnv {
  VITE_BACKEND?: string;
  VITE_ALLOW_SYNTHETIC?: string;
  VERCEL_ENV?: string;
}

export type BuildCheck = { ok: true; backend: BackendMode } | { ok: false; reason: string };

/**
 * The `vite build` guard:
 * 1. VITE_BACKEND must be set explicitly (no implicit default in a build).
 * 2. It must be one of the three modes.
 * 3. A Vercel production deployment (VERCEL_ENV=production) must use supabase.
 * 4. A synthetic build (sql-preview or local) needs VITE_ALLOW_SYNTHETIC=1, so it is always deliberate.
 */
export function checkBuildEnv(env: BuildEnv): BuildCheck {
  const parsed = parseBackendMode(env.VITE_BACKEND);
  if (parsed === null) {
    return { ok: false, reason: 'VITE_BACKEND is not set. Set VITE_BACKEND=supabase for a real build, or VITE_BACKEND=sql-preview|local with VITE_ALLOW_SYNTHETIC=1 for a synthetic preview build.' };
  }
  if (parsed === 'invalid') {
    return { ok: false, reason: `VITE_BACKEND="${env.VITE_BACKEND}" is not one of: ${BACKEND_MODES.join(', ')}.` };
  }
  if ((env.VERCEL_ENV ?? '').trim().toLowerCase() === 'production' && parsed !== 'supabase') {
    return { ok: false, reason: `Refusing a production build (VERCEL_ENV=production) with VITE_BACKEND=${parsed}: production must use supabase. Synthetic data must never ship to production.` };
  }
  if (isSynthetic(parsed) && (env.VITE_ALLOW_SYNTHETIC ?? '').trim() !== '1') {
    return { ok: false, reason: `VITE_BACKEND=${parsed} builds a synthetic-data app. Set VITE_ALLOW_SYNTHETIC=1 to confirm that is intended.` };
  }
  return { ok: true, backend: parsed };
}

/**
 * The runtime choice. An explicit VITE_BACKEND wins (an invalid value is reported, never guessed).
 * Unset: sql-preview in `vite dev`; supabase in a build (the build guard makes that unreachable).
 */
export function runtimeBackendMode(raw: string | undefined, isDev: boolean): BackendMode | { problem: string } {
  const parsed = parseBackendMode(raw);
  if (parsed === 'invalid') return { problem: `VITE_BACKEND="${raw}" is not one of: ${BACKEND_MODES.join(', ')}.` };
  return parsed ?? (isDev ? 'sql-preview' : 'supabase');
}
