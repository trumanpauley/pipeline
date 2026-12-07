import type { SyntheticAuthControls, SyntheticUser } from '../../auth/AuthAdapter';
import type { UserDirectory } from '../../auth/syntheticAuth';
import type { PreviewDb } from './db';

/**
 * Dev-only controls for the sql-preview backend (the data API behind DevPanel). These run as the
 * database superuser on the in-browser synthetic database: they are tooling, never part of the
 * product's API, and they do not exist in a supabase build.
 */

const USER_SELECT = `
  select u.id::text as id, u.email, p.handle, p.display_name, (p.user_id is not null) as has_profile,
         coalesce((select a.lifetime_earned from app.karma_accounts a where a.owner_kind = 'user' and a.owner_id = u.id), 0)::int as lifetime_karma,
         (select count(*) from app.intro_requests r
           where r.current_holder = u.id and r.status in ('pending', 'forwarded', 'accepted'))::int as waiting
  from auth.users u left join app.profiles p on p.user_id = u.id`;

export function userDirectory(db: PreviewDb): UserDirectory {
  return {
    async byId(id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      return (await db.sql<SyntheticUser>(`${USER_SELECT} where u.id = $1::uuid`, [id]))[0] ?? null;
    },
    async byEmail(email) {
      return (await db.sql<SyntheticUser>(`${USER_SELECT} where lower(u.email) = lower($1)`, [email]))[0] ?? null;
    },
    async insert(email) {
      const [row] = await db.sql<{ id: string }>(`insert into auth.users (email, email_confirmed_at) values (lower($1), now()) returning id::text as id`, [email]);
      return (await db.sql<SyntheticUser>(`${USER_SELECT} where u.id = $1::uuid`, [row.id]))[0];
    },
    async list(query, limit) {
      const q = query ? `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
      return db.sql<SyntheticUser>(`${USER_SELECT}
        where $1::text is null or p.display_name ilike $1 or p.handle ilike $1 or u.email ilike $1
        order by (p.user_id is null), waiting desc, p.display_name nulls last, u.email
        limit $2`, [q, limit]);
    },
  };
}

export interface PreviewControls {
  readonly persistence: 'indexeddb' | 'memory';
  /** The signed-in synthetic user, with a profile summary. */
  currentUser(): Promise<SyntheticUser | null>;
  listUsers(query?: string, limit?: number): Promise<SyntheticUser[]>;
  switchUser(userId: string): Promise<void>;
  /** A new auth user with no profile: the app then runs the real onboarding (profile_upsert). */
  createUser(email?: string): Promise<SyntheticUser>;
  /**
   * Simulated time: moves every intro's timestamps (and rate-limit windows) back by `hours`, as if that
   * much time had passed, then runs the pg_cron job `app.intro_expire_due()`. Append-only ledger and
   * audit rows keep their real timestamps.
   */
  advanceTime(hours: number): Promise<{ expired: number; offsetHours: number }>;
  /** Runs `app.intro_expire_due()` now (what pg_cron does every 5 minutes in production). */
  expireDue(): Promise<number>;
  /** Total simulated hours advanced since the database was built. */
  offsetHours(): Promise<number>;
  /** `app.reconcile()`: every ledger invariant, for a quick health check. */
  reconcile(): Promise<{ check_name: string; ok: boolean; detail: string }[]>;
  /** Wipes the preview database back to the seed (and reloads the page in the browser). */
  reset(): Promise<void>;
  /** Called after any control changes data or identity. */
  subscribe(cb: () => void): () => void;
}

export function createPreviewControls(db: PreviewDb, auth: SyntheticAuthControls, opts: { reset: () => Promise<void> }): PreviewControls {
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((l) => l());
  const dir = userDirectory(db);
  const offset = async () => Number((await db.sql<{ value: string }>(`select value from preview.meta where key = 'clock_offset_hours'`))[0]?.value ?? 0);

  return {
    persistence: db.persistence,
    async currentUser() {
      const id = auth.currentUserId();
      return id ? dir.byId(id) : null;
    },
    listUsers: (query, limit) => auth.listUsers(query, limit),
    async switchUser(userId) { await auth.actAs(userId); changed(); },
    async createUser(email) {
      const s = await auth.createUser(email);
      changed();
      return (await dir.byId(s.userId))!;
    },
    async advanceTime(hours) {
      if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365) throw new Error('Advance by 1 hour to 1 year.');
      const h = Math.round(hours * 60) / 60;
      const res = await db.transaction(async (tx) => {
        const iv = `make_interval(mins => ${Math.round(h * 60)})`;
        await tx.query(`update app.intro_requests set expires_at = expires_at - ${iv}, created_at = created_at - ${iv},
                          resolved_at = resolved_at - ${iv}, updated_at = updated_at - ${iv}`);
        await tx.query(`update app.rate_limits set window_start = window_start - ${iv}`);
        await tx.query(`insert into preview.meta (key, value) values ('clock_offset_hours', $1::text)
                        on conflict (key) do update set value = ((preview.meta.value)::numeric + $1::numeric)::text`, [h]);
        const n = (await tx.query<{ n: number }>(`select app.intro_expire_due() as n`)).rows[0].n;
        return n;
      });
      changed();
      return { expired: res, offsetHours: await offset() };
    },
    async expireDue() {
      const n = (await db.sql<{ n: number }>(`select app.intro_expire_due() as n`))[0].n;
      changed();
      return n;
    },
    offsetHours: offset,
    reconcile: () => db.sql(`select check_name, ok, detail from app.reconcile()`),
    reset: opts.reset,
    subscribe(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
}
