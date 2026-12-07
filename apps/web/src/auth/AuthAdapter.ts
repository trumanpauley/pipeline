/**
 * Authentication, behind one small interface (contract D7: Google OAuth + email OTP, PKCE).
 * The UI only talks to this; `localAuth` and `supabaseAuth` implement it.
 */
export interface Session { userId: string; email: string }

export interface AuthAdapter {
  /** `local` for every synthetic backend (in-memory and sql-preview): no network, fixed OTP code. */
  readonly kind: 'local' | 'supabase';
  getSession(): Promise<Session | null>;
  onChange(cb: (s: Session | null) => void): () => void;
  /** Redirects to Google (Supabase) or signs in as the local demo persona. */
  signInWithGoogle(): Promise<void>;
  sendEmailOtp(email: string): Promise<void>;
  verifyEmailOtp(email: string, code: string): Promise<Session>;
  signOut(): Promise<void>;
  /** Shown under the OTP field on the local backend only. */
  readonly devHint?: string;
  /** sql-preview only: act as any synthetic user, or create one (see syntheticAuth.ts). */
  readonly synthetic?: SyntheticAuthControls;
}

/** A synthetic account in the preview database (auth.users plus its profile, if it has one). */
export interface SyntheticUser {
  id: string;
  email: string | null;
  handle: string | null;
  display_name: string | null;
  has_profile: boolean;
  lifetime_karma: number;
  /** Open intro requests waiting on this person (as intermediary or target). Helps pick who to act as. */
  waiting: number;
}

export interface SyntheticAuthControls {
  currentUserId(): string | null;
  listUsers(query?: string, limit?: number): Promise<SyntheticUser[]>;
  /** Signs in as an existing synthetic user. Notifies onChange listeners (queries refetch). */
  actAs(userId: string): Promise<Session>;
  /** Inserts a new auth user (no profile yet: the app's onboarding runs the real profile_upsert). */
  createUser(email?: string): Promise<Session>;
}
