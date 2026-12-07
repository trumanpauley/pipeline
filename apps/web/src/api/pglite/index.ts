import type { AuthAdapter, SyntheticAuthControls } from '../../auth/AuthAdapter';
import { browserSessionStore, createSyntheticAuth, type SessionStore } from '../../auth/syntheticAuth';
import { createPreviewControls, userDirectory, type PreviewControls } from './controls';
import { deleteIndexedDb, openPreviewDatabase, type PreviewDb } from './db';
import { createPgliteApi, type SqlPreviewApi } from './pgliteApi';

/**
 * The sql-preview backend: the real Pipeline V1 SQL in PGlite, synthetic data, several synthetic users.
 * Loaded only through a dynamic import from src/api/backend.ts, and replaced by a stub in supabase builds
 * (vite.config.ts), so PGlite never ships with production.
 */

export type { PreviewControls } from './controls';
export type { SqlPreviewApi } from './pgliteApi';

/** The seed user "Continue with Google" acts as (Ada Quispe, a Harvard admin in seed/synthetic.sql). */
export const DEFAULT_SEED_EMAIL = 'ada-quispe@college.harvard.example.edu';

export interface SqlPreview {
  api: SqlPreviewApi;
  auth: AuthAdapter & { synthetic: SyntheticAuthControls };
  preview: PreviewControls;
  db: PreviewDb;
}

/** Wires the API, the synthetic auth and the dev controls to one database. Used by the app and the tests. */
export function createSqlPreview(db: PreviewDb, opts: { store?: SessionStore; reset?: () => Promise<void> } = {}): SqlPreview {
  const auth = createSyntheticAuth({ directory: userDirectory(db), store: opts.store ?? browserSessionStore(), defaultEmail: DEFAULT_SEED_EMAIL });
  const api = createPgliteApi(db, () => auth.synthetic.currentUserId());
  const preview = createPreviewControls(db, auth.synthetic, { reset: opts.reset ?? (async () => { throw new Error('reset is not available here'); }) });
  return { api, auth, preview, db };
}

/** Browser entry: opens (or builds) the persisted preview database and mounts the floating dev panel. */
export async function loadSqlPreviewBackend(): Promise<SqlPreview> {
  const persist = (import.meta.env.VITE_PREVIEW_PERSIST as string | undefined) !== '0';
  const db = await openPreviewDatabase({ persist });
  const store = browserSessionStore();
  const parts = createSqlPreview(db, {
    store,
    reset: async () => {
      store.set(null);
      try { await db.close(); } catch { /* already closed */ }
      if (db.persistence === 'indexeddb') await deleteIndexedDb();
      window.location.assign('/');
    },
  });
  if ((import.meta.env.VITE_DEVPANEL as string | undefined) !== 'off' && typeof document !== 'undefined') {
    const { mountFloatingDevPanel } = await import('./DevPanel');
    mountFloatingDevPanel(parts.preview);
  }
  return parts;
}
