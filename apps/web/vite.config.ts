/// <reference types="vitest" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { checkBuildEnv } from './src/api/backendMode';

const SYNTHETIC_ENTRIES = [/\/src\/api\/pglite\/index\.ts$/, /\/src\/api\/localBackend\.ts$/];
// vite.config runs in Node; declared here so the browser tsconfig needs no @types/node.
declare const process: { env: Record<string, string | undefined>; cwd(): string };

const STUB = decodeURIComponent(new URL('./src/api/syntheticStub.ts', import.meta.url).pathname);

/** In a supabase build, the synthetic backends (PGlite, seed data) are replaced by a stub that throws. */
function stripSynthetic(): Plugin {
  return {
    name: 'pipeline-strip-synthetic',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || source.includes('syntheticStub')) return null;
      const r = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (r && SYNTHETIC_ENTRIES.some((re) => re.test(r.id.split('?')[0]))) return STUB;
      return null;
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const env: Record<string, string | undefined> = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  let backend: string | undefined;
  if (command === 'build' && !process.env.VITEST) {
    // Production safety: synthetic data is never used silently in a build (src/api/backendMode.ts).
    const check = checkBuildEnv({ VITE_BACKEND: env.VITE_BACKEND, VITE_ALLOW_SYNTHETIC: env.VITE_ALLOW_SYNTHETIC, VERCEL_ENV: env.VERCEL_ENV });
    if (!check.ok) throw new Error(`[pipeline build guard] ${check.reason}`);
    backend = check.backend;
    console.log(`[pipeline build guard] VITE_BACKEND=${backend}${backend === 'supabase' ? '' : ' (synthetic preview build)'}`);
  }
  return {
    plugins: [react(), ...(backend === 'supabase' ? [stripSynthetic()] : [])],
    // PGlite ships its own WebAssembly; don't pre-bundle it.
    optimizeDeps: { exclude: ['@electric-sql/pglite'] },
    server: { port: 5190 },
    preview: { port: 5191 },
    test: { environment: 'node', include: ['src/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 120_000 },
  };
});
