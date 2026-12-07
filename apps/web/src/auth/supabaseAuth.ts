import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthAdapter, Session } from './AuthAdapter';

/** Supabase Auth: Google provider and email OTP, PKCE flow (the client is created with flowType 'pkce'). */
export function createSupabaseAuth(sb: SupabaseClient): AuthAdapter {
  const toSession = (u: { id: string; email?: string } | null | undefined): Session | null => (u ? { userId: u.id, email: u.email ?? '' } : null);
  return {
    kind: 'supabase',
    async getSession() {
      const { data } = await sb.auth.getSession();
      return toSession(data.session?.user);
    },
    onChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_e, session) => cb(toSession(session?.user)));
      return () => data.subscription.unsubscribe();
    },
    async signInWithGoogle() {
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/app` } });
      if (error) throw error;
    },
    async sendEmailOtp(email) {
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: `${window.location.origin}/app` } });
      if (error) throw error;
    },
    async verifyEmailOtp(email, code) {
      const { data, error } = await sb.auth.verifyOtp({ email, token: code, type: 'email' });
      if (error || !data.user) throw error ?? new Error('Could not verify the code.');
      return toSession(data.user)!;
    },
    async signOut() {
      await sb.auth.signOut();
    },
  };
}
