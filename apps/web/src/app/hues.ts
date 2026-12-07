/**
 * One identity hue per community, used only as a small dot (DESIGN §2: never a gradient banner).
 * The contract's Community type has no colour field yet, so this is a client-side fallback keyed by slug.
 */
export const COMMUNITY_HUES: Record<string, number> = {
  halden: 228, 'halden-rowing': 196, 'halden-founders': 268, northgate: 210, 'northgate-product': 160, 'northgate-insights': 288, 'climate-builders': 140, 'fintech-operators': 36,
};
export const hueFor = (slug: string) => COMMUNITY_HUES[slug] ?? [...slug].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
