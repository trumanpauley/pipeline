import type { PipelineApi } from './PipelineApi';
import type { AuthAdapter } from '../auth/AuthAdapter';

/**
 * Picks the backend from VITE_BACKEND ("local" | "supabase"). Defaults to local in `vite dev` and to
 * supabase in production builds, so a deployed build can never silently show synthetic data.
 * Both implementations are loaded with dynamic import: the local dataset never ships in a supabase
 * bundle's critical path, and supabase-js never loads for local development.
 */

export type BackendKind = 'local' | 'supabase';

export interface Backend {
  kind: BackendKind;
  api: PipelineApi;
  auth: AuthAdapter;
  /** Local only: wipe the synthetic dataset back to its seed. */
  reset?: () => void;
}

export interface BackendProblem { kind: BackendKind; problem: string }

export function selectedBackend(): BackendKind {
  const raw = (import.meta.env.VITE_BACKEND as string | undefined)?.trim().toLowerCase();
  if (raw === 'local' || raw === 'supabase') return raw;
  return import.meta.env.DEV ? 'local' : 'supabase';
}

const SNAPSHOT = 'pipeline-v1-local-state';

export async function loadBackend(): Promise<Backend | BackendProblem> {
  const kind = selectedBackend();
  if (kind === 'supabase') {
    const [{ getSupabase }, { createSupabaseApi }, { createSupabaseAuth }] = await Promise.all([
      import('./supabaseClient'), import('./supabaseApi'), import('../auth/supabaseAuth'),
    ]);
    const { client, problem } = getSupabase();
    if (!client) return { kind, problem: problem ?? 'Supabase is not configured.' };
    return { kind, api: createSupabaseApi(client), auth: createSupabaseAuth(client) };
  }

  const [{ createLocalApi }, { seedState }, { createLocalAuth, localSessionUser }, { PEOPLE, YOU_KEY }] = await Promise.all([
    import('./localApi'), import('./local/state'), import('../auth/localAuth'), import('./local/seed'),
  ]);
  let state;
  try {
    const raw = sessionStorage.getItem(SNAPSHOT);
    state = raw ? JSON.parse(raw) : undefined;
    if (state && state.version !== 1) state = undefined;
  } catch {
    state = undefined;
  }
  let timer = 0;
  const api = createLocalApi({
    state: state ?? seedState(),
    currentUser: localSessionUser,
    onChange: (s) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { try { sessionStorage.setItem(SNAPSHOT, JSON.stringify(s)); } catch { /* quota: keep in memory */ } }, 150);
    },
  });
  const auth = createLocalAuth({ userFor: (email) => api.authUserFor(email), googleEmail: PEOPLE.find((p) => p.key === YOU_KEY)!.email });
  return {
    kind, api, auth,
    reset: () => { sessionStorage.removeItem(SNAPSHOT); window.location.reload(); },
  };
}
