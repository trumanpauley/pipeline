import type { AuthAdapter, Session } from './AuthAdapter';

const KEY = 'pipeline-v1-local-session';
export const LOCAL_OTP = '000000';

/**
 * Local development auth. No network, no real accounts. "Continue with Google" signs in as the
 * synthetic persona; email OTP accepts any address with the fixed code 000000. The session lives in
 * sessionStorage for this tab only.
 */
export function createLocalAuth(opts: { userFor: (email: string) => string; googleEmail: string }): AuthAdapter {
  const listeners = new Set<(s: Session | null) => void>();
  const read = (): Session | null => {
    try { return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Session | null; } catch { return null; }
  };
  const write = (s: Session | null) => {
    if (s) sessionStorage.setItem(KEY, JSON.stringify(s)); else sessionStorage.removeItem(KEY);
    listeners.forEach((l) => l(s));
  };
  const pending = new Set<string>();
  return {
    kind: 'local',
    devHint: `Local backend: use code ${LOCAL_OTP}. No email is sent.`,
    async getSession() { return read(); },
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    async signInWithGoogle() {
      write({ userId: opts.userFor(opts.googleEmail), email: opts.googleEmail });
    },
    async sendEmailOtp(email) {
      const e = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Enter a valid email address.');
      pending.add(e);
    },
    async verifyEmailOtp(email, code) {
      const e = email.trim().toLowerCase();
      if (!pending.has(e)) throw new Error('Request a new code first.');
      if (code.trim() !== LOCAL_OTP) throw new Error('That code is not right. Check it and try again.');
      pending.delete(e);
      const s = { userId: opts.userFor(e), email: e };
      write(s);
      return s;
    },
    async signOut() { write(null); },
  };
}

/** The signed-in user id, read synchronously by the local API. */
export function localSessionUser(): string | null {
  try { return (JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Session | null)?.userId ?? null; } catch { return null; }
}
