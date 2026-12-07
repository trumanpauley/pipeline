import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The browser Supabase client for Pipeline V1. Only a publishable/anon key may ever be used here.
 * The guard below is the one from events/src/lib/supabase.ts: it refuses secret or service-role keys.
 * Nothing calls this until VITE_BACKEND=supabase and the owner has created the Pipeline V1 project.
 */

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim();

function atobSafe(s: string): string {
  try {
    return atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return '';
  }
}

export function describeConfigProblem(u = url, k = key): string | null {
  if (!u || !k) return 'VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are not set.';
  if (u.includes('YOUR_PROJECT_REF') || k.includes('YOUR_SUPABASE')) return 'The Supabase values are still the placeholders from .env.example.';
  if (!/^https?:\/\/[^\s"']+$/.test(u)) return `VITE_SUPABASE_URL should look like https://abcd1234.supabase.co (got "${u}").`;
  if (/["'\s]/.test(k)) return 'VITE_SUPABASE_PUBLISHABLE_KEY contains quotes or spaces. Paste only the key itself.';
  if (/^sb_secret_/.test(k) || /service_role/.test(atobSafe(k.split('.')[1] ?? ''))) {
    return 'That is the secret/service-role key. Use the publishable (sb_publishable_…) or anon key instead.';
  }
  return null;
}

let client: SupabaseClient | null = null;
let problem = describeConfigProblem();

/** Lazily creates the client so the local backend never constructs one. */
export function getSupabase(): { client: SupabaseClient | null; problem: string | null } {
  if (client || problem) return { client, problem };
  try {
    client = createClient(url!, key!, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  } catch (e) {
    problem = `Could not connect to Supabase: ${(e as Error).message}`;
  }
  return { client, problem };
}
