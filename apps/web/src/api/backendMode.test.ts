import { describe, expect, it } from 'vitest';
import { checkBuildEnv, parseBackendMode, runtimeBackendMode } from './backendMode';

describe('checkBuildEnv (vite build guard)', () => {
  it('fails when VITE_BACKEND is unset or blank', () => {
    expect(checkBuildEnv({}).ok).toBe(false);
    expect(checkBuildEnv({ VITE_BACKEND: '  ' }).ok).toBe(false);
    expect(checkBuildEnv({ VITE_ALLOW_SYNTHETIC: '1' }).ok).toBe(false);
  });

  it('fails on an unknown backend', () => {
    const r = checkBuildEnv({ VITE_BACKEND: 'postgres', VITE_ALLOW_SYNTHETIC: '1' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/not one of/);
  });

  it('allows supabase anywhere, including Vercel production', () => {
    expect(checkBuildEnv({ VITE_BACKEND: 'supabase' })).toEqual({ ok: true, backend: 'supabase' });
    expect(checkBuildEnv({ VITE_BACKEND: 'supabase', VERCEL_ENV: 'production' })).toEqual({ ok: true, backend: 'supabase' });
    expect(checkBuildEnv({ VITE_BACKEND: 'SUPABASE', VERCEL_ENV: 'preview' })).toEqual({ ok: true, backend: 'supabase' });
  });

  it('refuses a synthetic backend in Vercel production, even with VITE_ALLOW_SYNTHETIC=1', () => {
    for (const b of ['sql-preview', 'local']) {
      const r = checkBuildEnv({ VITE_BACKEND: b, VERCEL_ENV: 'production', VITE_ALLOW_SYNTHETIC: '1' });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(/production must use supabase/);
    }
    expect(checkBuildEnv({ VITE_BACKEND: 'sql-preview', VERCEL_ENV: 'Production', VITE_ALLOW_SYNTHETIC: '1' }).ok).toBe(false);
  });

  it('requires VITE_ALLOW_SYNTHETIC=1 for a synthetic build outside production', () => {
    expect(checkBuildEnv({ VITE_BACKEND: 'sql-preview' }).ok).toBe(false);
    expect(checkBuildEnv({ VITE_BACKEND: 'local', VITE_ALLOW_SYNTHETIC: 'true' }).ok).toBe(false);
    expect(checkBuildEnv({ VITE_BACKEND: 'sql-preview', VITE_ALLOW_SYNTHETIC: '1' })).toEqual({ ok: true, backend: 'sql-preview' });
    expect(checkBuildEnv({ VITE_BACKEND: 'local', VITE_ALLOW_SYNTHETIC: '1', VERCEL_ENV: 'preview' })).toEqual({ ok: true, backend: 'local' });
  });
});

describe('runtime selection', () => {
  it('parses the three modes and rejects others', () => {
    expect(parseBackendMode('sql-preview')).toBe('sql-preview');
    expect(parseBackendMode(undefined)).toBeNull();
    expect(parseBackendMode('mock')).toBe('invalid');
  });
  it('defaults to sql-preview in dev and supabase in a build; never guesses on a bad value', () => {
    expect(runtimeBackendMode(undefined, true)).toBe('sql-preview');
    expect(runtimeBackendMode(undefined, false)).toBe('supabase');
    expect(runtimeBackendMode('local', false)).toBe('local');
    expect(runtimeBackendMode('nope', true)).toEqual({ problem: expect.stringMatching(/not one of/) });
  });
});
