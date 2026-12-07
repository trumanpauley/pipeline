/**
 * What a supabase build gets instead of the synthetic backends (vite.config.ts redirects
 * src/api/pglite/index.ts and src/api/localBackend.ts here). Nothing synthetic, and no PGlite, ships.
 */
const refuse = (): never => {
  throw new Error('Synthetic backends are not part of this build (VITE_BACKEND=supabase).');
};
export const loadSqlPreviewBackend = refuse;
export const loadLocalBackend = refuse;
