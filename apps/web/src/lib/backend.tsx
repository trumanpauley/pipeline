import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Backend } from '../api/backend';
import type { Session } from '../auth/AuthAdapter';
import { ApiError } from '../api/types';

interface Ctx {
  backend: Backend;
  session: Session | null | undefined; // undefined = still loading
  /** Bumped after every mutation so queries refetch. */
  version: number;
  invalidate: () => void;
  /** Called by useQuery/useMutation when an RPC fails with `not_authenticated` (see useAuthExpired). */
  authExpired: (e: ApiError) => void;
  /** Registers the app-wide handler; returns an unsubscribe. */
  setAuthExpiredHandler: (fn: ((e: ApiError) => void) | null) => () => void;
}

const BackendCtx = createContext<Ctx | null>(null);

/**
 * `onAuthExpired` (optional): one place to react to a session that ended mid-use (any RPC answering
 * `not_authenticated` through useQuery or useMutation), e.g. navigate to sign-in with a return path.
 * It can also be set from inside the tree with `useAuthExpired(handler)`; the hook's handler wins.
 */
export function BackendProvider({ backend, children, onAuthExpired }: { backend: Backend; children: ReactNode; onAuthExpired?: (e: ApiError) => void }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    backend.auth.getSession().then((s) => live && setSession(s));
    const off = backend.auth.onChange((s) => { setSession(s); setVersion((v) => v + 1); });
    return () => { live = false; off(); };
  }, [backend]);
  const invalidate = useCallback(() => setVersion((v) => v + 1), []);
  const propHandler = useRef(onAuthExpired);
  propHandler.current = onAuthExpired;
  const hookHandler = useRef<((e: ApiError) => void) | null>(null);
  const authExpired = useCallback((e: ApiError) => { (hookHandler.current ?? propHandler.current)?.(e); }, []);
  const setAuthExpiredHandler = useCallback((fn: ((e: ApiError) => void) | null) => {
    hookHandler.current = fn;
    return () => { if (hookHandler.current === fn) hookHandler.current = null; };
  }, []);
  const value = useMemo(() => ({ backend, session, version, invalidate, authExpired, setAuthExpiredHandler }), [backend, session, version, invalidate, authExpired, setAuthExpiredHandler]);
  return <BackendCtx.Provider value={value}>{children}</BackendCtx.Provider>;
}

export function useBackend(): Ctx {
  const c = useContext(BackendCtx);
  if (!c) throw new Error('useBackend outside BackendProvider');
  return c;
}
export const useApi = () => useBackend().backend.api;

/** True for every synthetic backend (sql-preview and local): show the persistent synthetic-data notice. */
export const useSynthetic = () => useBackend().backend.synthetic;

/**
 * sql-preview only: the dev controls (act as / create user / advance time / reset), or null on other
 * backends. Render `DevPanel` from src/api/pglite/DevPanel.tsx with them, or build your own UI.
 * Switching user notifies the auth adapter, so every `useQuery` refetches as the new user.
 */
export const usePreviewControls = () => useBackend().backend.preview ?? null;

/**
 * Registers the app-wide "session ended" handler (one per app; the latest mounted wins). Every useQuery
 * and useMutation that fails with `not_authenticated` calls it once per failure, so screens no longer
 * need to pass their errors to a per-screen guard.
 */
export function useAuthExpired(handler: (e: ApiError) => void) {
  const { setAuthExpiredHandler } = useBackend();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => setAuthExpiredHandler((e) => ref.current(e)), [setAuthExpiredHandler]);
}

const asApiError = (err: unknown) => (err instanceof ApiError ? err : new ApiError('unknown', String(err)));

export interface Query<T> { data: T | undefined; error: ApiError | null; loading: boolean; reload: () => void }

/**
 * A tiny data hook: runs `fn` when deps or the global version change, keeps the previous data while
 * reloading (no flashes), and ignores stale responses.
 */
export function useQuery<T>(fn: (() => Promise<T>) | null, deps: unknown[]): Query<T> {
  const { version, authExpired } = useBackend();
  const [state, setState] = useState<{ data: T | undefined; error: ApiError | null; loading: boolean }>({ data: undefined, error: null, loading: !!fn });
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    if (!fn) { setState({ data: undefined, error: null, loading: false }); return; }
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    fn().then(
      (data) => { if (mine === seq.current) setState({ data, error: null, loading: false }); },
      (err: unknown) => {
        if (mine !== seq.current) return;
        const e = asApiError(err);
        setState((s) => ({ data: s.data, error: e, loading: false }));
        if (e.code === 'not_authenticated') authExpired(e);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

/**
 * Runs a mutation, then invalidates every query. Returns [run, busy, error]. `run` resolves to
 * `{ value }` on success (truthy even for void RPCs) and `null` on failure, with `error` set.
 */
export function useMutation<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const { invalidate, authExpired } = useBackend();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const run = useCallback(async (...args: A): Promise<{ value: R } | null> => {
    setBusy(true); setError(null);
    try {
      const value = await fn(...args);
      invalidate();
      return { value };
    } catch (e) {
      const err = asApiError(e);
      setError(err);
      if (err.code === 'not_authenticated') authExpired(err);
      return null;
    } finally {
      setBusy(false);
    }
  }, [fn, invalidate, authExpired]);
  return [run, busy, error, () => setError(null)] as const;
}

/**
 * Plain-language messages for the contract's error codes.
 * @deprecated Use `errorCopy` from src/app/errors.ts (context-aware copy). Kept for compatibility.
 */
export function errorText(e: ApiError | null | undefined): string | null {
  if (!e) return null;
  switch (e.code) {
    case 'not_authenticated': return 'Your session ended. Sign in again.';
    case 'forbidden': return 'You can’t do that here.';
    case 'not_found': return 'We couldn’t find that. It may not be visible to you.';
    case 'invalid_input': return 'Something in that isn’t quite right. Check it and try again.';
    case 'insufficient_karma': return 'Not enough karma for this one. Choose another way to cover it.';
    case 'duplicate_request':
      if (e.detail === 'handle_taken') return 'That handle is taken. Try another.';
      return 'That’s already been done. There’s an open request or report for this.';
    case 'invalid_state': return 'This request has moved on. Refresh to see where it is.';
    case 'rate_limited': return 'Too many tries. Wait a moment and try again.';
    case 'consent_required': return 'That route is no longer available. Pick another.';
    case 'budget_exceeded': return 'That budget can’t cover this request. Try your own karma.';
    default: return 'Something went wrong. Try again.';
  }
}
