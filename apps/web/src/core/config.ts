/**
 * Versioned configuration, mirroring `app.routing_config` and `app.economy_config` (contract D9).
 * Nothing in core/ hardcodes a weight, price or reward: every function takes one of these objects.
 * The values below are the LOCAL DEVELOPMENT defaults only. Production values live in the database.
 */

export interface RoutingConfig {
  version: number;
  /** Weights inside the logistic hop model (contract §4). Names as in `app.routing_config` (w_help → w_helpfulness). */
  w_comfort: number;
  w_strength: number;
  w_trust: number;
  w_helpfulness: number;
  w_karma: number;
  bias: number;
  /** Cap on ln(1 + lifetime karma). Validation requires w_karma × karma_cap ≤ 0.2 (≤ ±0.05 on hop_p). */
  karma_cap: number;
  /** Multiplier (1 − hop_penalty)^(k−1) per extra intermediary. */
  hop_penalty: number;
  /** Comfort (0–100) below which an edge is excluded. */
  comfort_floor: number;
  /** Comfort (0–1) assumed when it is unknown (a penalty: lower than a comfortable rating). */
  unknown_comfort: number;
  max_intermediaries: number;
  /** Alternates must differ in the first intermediary or share at most this share of their nodes (fixed at 0.5 in SQL). */
  diversity_max_shared: number;
  /** Top-N edges per node kept during expansion. */
  degree_cap: number;
  /** Beta prior for helpfulness = (completed + a) / (asked + a + b). */
  helpfulness_prior_a: number;
  helpfulness_prior_b: number;
  /** route_p thresholds for likelihood bands. */
  band_high: number;
  band_medium: number;
}

/** Mirrors routing_config v1 seeded in apps/web/supabase (20261207000001_foundation.sql). Placeholders. */
export const DEFAULT_ROUTING: RoutingConfig = {
  version: 1,
  w_comfort: 3.0,
  w_strength: 1.5,
  w_trust: 1.0,
  w_helpfulness: 0.5,
  w_karma: 0.04,
  bias: -2.0,
  karma_cap: 5.0,
  hop_penalty: 0.10,
  comfort_floor: 25,
  unknown_comfort: 0.30,
  max_intermediaries: 3,
  diversity_max_shared: 0.5,
  degree_cap: 200,
  helpfulness_prior_a: 2.0,
  helpfulness_prior_b: 2.0,
  band_high: 0.55,
  band_medium: 0.30,
};

export interface EconomyConfig {
  version: number;
  /** Karma granted once when a profile is created (placeholder 100). */
  signup_grant: number;
  /** price = per_intermediary × k, clamped to [min, max]. A direct route (k = 0) is free (contract §6, v0.2). */
  intro_price: { per_intermediary: number; min: number; max: number };
  /** Share of the price paid to intermediaries on completion (the rest goes to the system account). */
  intermediary_share: number;
  /** Each holder gets `per_hop` hours; after the target accepts they have `confirm` hours to confirm. */
  expiry_hours: { per_hop: number; confirm: number };
  /** After a decline or expiry, a retry to the same person waits this long (rate_limited). */
  retry_cooldown_hours: number;
  rate_limits: { intro_requests_per_day: number };
  dispute_window_days: number;
}

/** Mirrors the placeholder row seeded in apps/web/supabase (20261207000001_foundation.sql). */
export const DEFAULT_ECONOMY: EconomyConfig = {
  version: 1,
  signup_grant: 100,
  intro_price: { per_intermediary: 25, min: 0, max: 500 },
  intermediary_share: 1,
  expiry_hours: { per_hop: 72, confirm: 168 },
  retry_cooldown_hours: 168,
  rate_limits: { intro_requests_per_day: 20 },
  dispute_window_days: 14,
};

export const introPrice = (k: number, cfg: EconomyConfig): number => {
  if (k <= 0) return 0;
  const { per_intermediary, min, max } = cfg.intro_price;
  return Math.round(Math.min(max, Math.max(min, per_intermediary * k)));
};

/** Split a settled price among intermediaries in integers. The remainder goes to the first intermediary (contract §6). */
export function splitReward(price: number, k: number, cfg: EconomyConfig): { perHop: number[]; system: number } {
  if (k <= 0) return { perHop: [], system: price };
  const pool = Math.floor(price * cfg.intermediary_share);
  const base = Math.floor(pool / k);
  const perHop = Array.from({ length: k }, () => base);
  perHop[0] += pool - base * k;
  return { perHop, system: price - pool };
}
