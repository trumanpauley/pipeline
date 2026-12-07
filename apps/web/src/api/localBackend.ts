import { createLocalApi } from './localApi';
import { seedState } from './local/state';
import { PEOPLE, YOU_KEY } from './local/seed';
import { createLocalAuth, localSessionUser } from '../auth/localAuth';

/**
 * The in-memory TypeScript backend (VITE_BACKEND=local), assembled for the browser. Loaded only by a
 * dynamic import from backend.ts, and replaced by a stub in supabase builds (vite.config.ts).
 */

const SNAPSHOT = 'pipeline-v1-local-state';

export function loadLocalBackend() {
  let state;
  try {
    const raw = sessionStorage.getItem(SNAPSHOT);
    state = raw ? JSON.parse(raw) : undefined;
    if (state && state.version !== 2) state = undefined;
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
    api, auth,
    reset: () => { sessionStorage.removeItem(SNAPSHOT); window.location.reload(); },
  };
}
