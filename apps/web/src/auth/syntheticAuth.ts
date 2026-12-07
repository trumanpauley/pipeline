import type { AuthAdapter, Session, SyntheticAuthControls, SyntheticUser } from './AuthAdapter';

export const SYNTHETIC_OTP = '000000';
const KEY = 'pipeline-v1-preview-session';

/** Where synthetic accounts live (the stub `auth.users` in the preview database). */
export interface UserDirectory {
  byId(id: string): Promise<SyntheticUser | null>;
  byEmail(email: string): Promise<SyntheticUser | null>;
  /** Inserts a confirmed auth user and returns it. */
  insert(email: string): Promise<SyntheticUser>;
  list(query: string | undefined, limit: number): Promise<SyntheticUser[]>;
}

/** Where the "signed in as" id is kept. sessionStorage by default: each tab can act as someone else. */
export interface SessionStore { get(): string | null; set(v: string | null): void }

export function browserSessionStore(): SessionStore {
  return {
    get: () => { try { return sessionStorage.getItem(KEY); } catch { return null; } },
    set: (v) => { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch { /* private mode */ } },
  };
}

export function memorySessionStore(initial: string | null = null): SessionStore {
  let v = initial;
  return { get: () => v, set: (x) => { v = x; } };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Synthetic sign-in for the sql-preview backend. No network and no real accounts: every account is a
 * row in the preview database's stub `auth.users`, and "signing in" only sets which uid the RPCs run
 * as (the `request.jwt.claim.sub` GUC that `auth.uid()` reads).
 *
 * - "Act as" any seed user, to test requester → intermediary → target in one browser.
 * - Email + code 000000: signs in as that address, creating a new auth user if needed. A new user has
 *   no profile, so the app's onboarding runs the real `api.profile_upsert`.
 * - "Continue with Google" acts as the default seed user.
 */
export function createSyntheticAuth(opts: { directory: UserDirectory; store?: SessionStore; defaultEmail?: string }): AuthAdapter & { synthetic: SyntheticAuthControls } {
  const dir = opts.directory;
  const store = opts.store ?? browserSessionStore();
  const listeners = new Set<(s: Session | null) => void>();
  const pending = new Set<string>();
  const sessionOf = (u: SyntheticUser): Session => ({ userId: u.id, email: u.email ?? '' });
  const signIn = (u: SyntheticUser): Session => {
    store.set(u.id);
    const s = sessionOf(u);
    listeners.forEach((l) => l(s));
    return s;
  };
  let created = 0;

  const synthetic: SyntheticAuthControls = {
    currentUserId: () => store.get(),
    listUsers: (query, limit = 50) => dir.list(query?.trim() || undefined, Math.max(1, Math.min(200, limit))),
    async actAs(userId) {
      const u = await dir.byId(userId);
      if (!u) throw new Error('That synthetic user does not exist (the preview may have been reset).');
      return signIn(u);
    },
    async createUser(email) {
      const e = (email ?? `new-${Date.now().toString(36)}-${++created}@preview.example.com`).trim().toLowerCase();
      if (!EMAIL.test(e)) throw new Error('Enter a valid email address.');
      const u = (await dir.byEmail(e)) ?? (await dir.insert(e));
      return signIn(u);
    },
  };

  return {
    kind: 'local',
    devHint: `Synthetic preview: use code ${SYNTHETIC_OTP}. No email is sent. A new address creates a new synthetic user.`,
    synthetic,
    async getSession() {
      const id = store.get();
      if (!id) return null;
      const u = await dir.byId(id);
      if (!u) { store.set(null); return null; }
      return sessionOf(u);
    },
    onChange(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    async signInWithGoogle() {
      const u = (opts.defaultEmail && (await dir.byEmail(opts.defaultEmail))) || (await dir.list(undefined, 1))[0];
      if (!u) throw new Error('The preview database has no users yet.');
      signIn(u);
    },
    async sendEmailOtp(email) {
      const e = email.trim().toLowerCase();
      if (!EMAIL.test(e)) throw new Error('Enter a valid email address.');
      pending.add(e);
    },
    async verifyEmailOtp(email, code) {
      const e = email.trim().toLowerCase();
      if (!pending.has(e)) throw new Error('Request a new code first.');
      if (code.trim() !== SYNTHETIC_OTP) throw new Error('That code is not right. Check it and try again.');
      pending.delete(e);
      return synthetic.createUser(e);
    },
    async signOut() {
      store.set(null);
      listeners.forEach((l) => l(null));
    },
  };
}
