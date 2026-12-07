/**
 * Authentication, behind one small interface (contract D7: Google OAuth + email OTP, PKCE).
 * The UI only talks to this; `localAuth` and `supabaseAuth` implement it.
 */
export interface Session { userId: string; email: string }

export interface AuthAdapter {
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
}
