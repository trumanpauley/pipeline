/**
 * Versioned configuration, mirroring `app.routing_config` and `app.economy_config` (contract D9).
 * Nothing in core/ hardcodes a weight, price or reward: every function takes one of these objects.
 * The values below are the LOCAL DEVELOPMENT defaults only. Production values live in the database.
 */

export interface RoutingConfig {
  version: number;
  /** Weights inside the logistic hop model (contract §4). */
  w_comfort: number;
  w_strength: number;
  w_trust: number;
  w_helpfulness: number;
  w_karma: number;
  bias: number;
  /** Cap on ln(1 + lifetime karma). */
  karma_cap: number;
  /** The karma term may move hop_p by at most this much (contract §4: ±0.05). */
  karma_max_delta: number;
  /** Multiplier (1 − hop_penalty)^(k−1) per extra intermediary. */
  hop_penalty: number;
  /** Comfort (0–100) below which an edge is excluded. Default: the "not comfortable" band. */
  comfort_floor: number;
  /** Logit penalty when comfort is unknown (strength-only with a penalty, §6.2). */
  unknown_comfort_penalty: number;
  max_intermediaries: number;
  /** Alternates must differ in the first intermediary or share at most this share of their nodes. */
  diversity_max_shared: number;
  /** Top-N edges per node kept during expansion. */
  degree_cap: number;
  /** route_p thresholds for likelihood bands. */
  band_high: number;
  band_medium: number;
}

export const DEFAULT_ROUTING: RoutingConfig = {
  version: 1,
  w_comfort: 3.2,
  w_strength: 2.2,
  w_trust: 1.0,
  w_helpfulness: 0.9,
  w_karma: 0.12,
  bias: -2.6,
  karma_cap: 6,
  karma_max_delta: 0.05,
  hop_penalty: 0.12,
  comfort_floor: 15,
  unknown_comfort_penalty: 0.9,
  max_intermediaries: 3,
  diversity_max_shared: 0.5,
  degree_cap: 200,
  band_high: 0.42,
  band_medium: 0.2,
};

export interface EconomyConfig {
  version: number;
  /** Karma granted once when a profile is created. */
  signup_grant: number;
  /** price = base + per_intermediary × k */
  intro_base_price: number;
  intro_price_per_intermediary: number;
  /** Share of the price paid to intermediaries on completion (the rest goes to the system account). */
  intermediary_share: number;
  intro_expiry_days: number;
  dispute_window_days: number;
}

export const DEFAULT_ECONOMY: EconomyConfig = {
  version: 1,
  signup_grant: 100,
  intro_base_price: 5,
  intro_price_per_intermediary: 15,
  intermediary_share: 1,
  intro_expiry_days: 14,
  dispute_window_days: 7,
};

export const introPrice = (k: number, cfg: EconomyConfig): number =>
  Math.max(0, Math.round(cfg.intro_base_price + cfg.intro_price_per_intermediary * k));

/** Split a settled price among intermediaries. Integer amounts; the remainder goes to the earliest hops. */
export function splitReward(price: number, k: number, cfg: EconomyConfig): { perHop: number[]; system: number } {
  const pool = Math.floor(price * cfg.intermediary_share);
  const base = Math.floor(pool / k);
  const rest = pool - base * k;
  const perHop = Array.from({ length: k }, (_, i) => base + (i < rest ? 1 : 0));
  return { perHop, system: price - pool };
}
