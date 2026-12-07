import { useEffect } from 'react';
import type { ApiError } from '../api/types';
import { useBackend } from '../lib/backend';
import { navigate } from '../lib/router';

/**
 * Plain-language copy for every contract error code (§1), with context where the same code means
 * different things in different places. Each message names the problem and the way forward.
 * `detail` is a machine hint and is never shown raw (contract §6).
 */
export type ErrorContext = 'intro' | 'route' | 'join' | 'moderation' | 'policy' | 'profile' | 'export' | 'delete' | 'consent' | 'generic';

export function errorCopy(e: ApiError | null | undefined, ctx: ErrorContext = 'generic', who?: string): string | null {
  if (!e) return null;
  switch (e.code) {
    case 'not_authenticated': return 'Your session ended. Taking you to sign in again…';
    case 'consent_required': return 'Save your comfort first, then request. If you just did, this route has changed: go back to see the current ones.';
    case 'insufficient_karma': return 'You don’t have enough karma for this one. Choose a route with fewer steps, or another way to cover it.';
    case 'budget_exceeded': return e.detail === 'max_price'
      ? 'This intro costs more than your organisation covers per request. Use your own karma, or pick a shorter route.'
      : 'Your organisation’s budget can’t cover this right now. Use your own karma instead.';
    case 'rate_limited':
      if (ctx === 'intro') return e.detail === 'retry_cooldown' ? `It’s too soon to ask ${who ?? 'this person'} again. Try another route or another day.` : 'You’ve sent the most requests allowed today. Try again tomorrow.';
      if (ctx === 'export') return 'You just downloaded your data. Wait a minute and try again.';
      return 'That’s a lot of tries in a short time. Wait a moment and try again.';
    case 'not_found':
      if (ctx === 'route') return 'We couldn’t find that person. They may not be visible to you.';
      if (ctx === 'moderation') return 'That request has already been handled.';
      return 'We couldn’t find that. It may have moved or not be visible to you.';
    case 'forbidden':
      if (ctx === 'join') return e.detail === 'domain' ? 'This community needs a verified email from its organisation.' : 'This community is invite only.';
      if (ctx === 'intro') return e.detail === 'not_eligible' ? 'Your organisation covers intros only for some communities. Use your own karma instead.' : 'Your organisation doesn’t cover intros right now. Use your own karma instead.';
      if (ctx === 'moderation' || ctx === 'policy') return 'Only moderators and organisation admins can do this.';
      return 'You don’t have permission to do that here.';
    case 'invalid_input':
      if (ctx === 'delete') return 'That handle doesn’t match. Type it exactly as shown.';
      if (ctx === 'profile' && e.detail === 'handle') return 'Handles use 3–30 lowercase letters, numbers or dashes.';
      if (ctx === 'policy') return 'Check the numbers: caps are whole numbers, and the price limit is empty or at least 1.';
      return 'Something in that isn’t quite right. Check it and try again.';
    case 'duplicate_request':
      if (e.detail === 'handle_taken') return 'That handle is taken. Try another.';
      if (ctx === 'intro') return `You already have an open request to ${who ?? 'this person'}. You’ll find it in Intros.`;
      return 'That’s already been done.';
    case 'invalid_state':
      if (ctx === 'profile') return 'Join or request at least one community first.';
      return 'This has moved on since you opened it. It’s been refreshed.';
    default: return 'Something went wrong. Try again.';
  }
}

/** Where to come back to after signing in again. Only in-app paths are accepted. */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return /^\/app(\/[\w\-./%]*)?$/.test(raw) && !raw.includes('//') ? raw : null;
}

export function loginWithReturn(path = window.location.pathname) {
  // Several guards can fire for one expiry; only the first (still on an /app page) decides where to return.
  if (!window.location.pathname.startsWith('/app')) return;
  navigate(`/login?next=${encodeURIComponent(path)}`, { replace: true });
}

/**
 * An expired session surfaces as `not_authenticated` from any RPC. Sign out locally and go to /login,
 * remembering the current page so sign-in returns there.
 */
export function useSessionGuard(...errors: (ApiError | null | undefined)[]) {
  const { backend } = useBackend();
  const expired = errors.some((e) => e?.code === 'not_authenticated');
  useEffect(() => {
    if (!expired) return;
    const back = window.location.pathname;
    backend.auth.signOut().catch(() => undefined).finally(() => loginWithReturn(back));
  }, [expired, backend]);
}
