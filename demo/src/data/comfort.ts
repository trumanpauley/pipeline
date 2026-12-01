import { SEED_INTRO_COUNTS } from './ledger';
/**
 * Private comfort ratings (demo). Everything here is simulated and lives only in this tab.
 *
 * "How comfortable would you feel reaching out to [first name] for help?" is stored 0–100 and
 * shown only as words. It is directional (how John feels about Ryan says nothing about how Ryan
 * feels about John) and private: no screen ever shows what one person rated another, and John
 * only ever sees his own answers.
 */
export type ComfortEntry =
  | { kind: 'rated'; value: number }   // a deliberate 0–100 rating (0 is a real answer)
  | { kind: 'skipped' }                // "not now": still unrated, but offered again later
  | { kind: 'unknown' };               // "I don't know them"
/** John's own private answers about other people, keyed by that person's id. No entry = never asked. */
export type Ratings = Record<string, ComfortEntry>;

export const COMFORT_QUESTION = (first: string) => `How comfortable would you feel reaching out to ${first} for help?`;
export const PRIVACY_NOTE = 'Your response is private and helps Pipeline find better connection paths for you.';

export const COMFORT_BANDS: { min: number; max: number; label: string }[] = [
  { min: 0, max: 14, label: 'Not comfortable' },
  { min: 15, max: 34, label: 'Slightly comfortable' },
  { min: 35, max: 54, label: 'Somewhat comfortable' },
  { min: 55, max: 74, label: 'Comfortable' },
  { min: 75, max: 100, label: 'Very comfortable' },
];
export const comfortLabel = (v: number) => COMFORT_BANDS.find((b) => v >= b.min && v <= b.max)?.label ?? '';

export function describeEntry(e: ComfortEntry | undefined): string {
  if (!e) return 'Not rated yet';
  if (e.kind === 'rated') return comfortLabel(e.value);
  if (e.kind === 'unknown') return 'You said you do not know them';
  return 'Skipped for now';
}

/** Fictional record of introductions people have made through Pipeline. Used only as a routing signal. */
/** Successful introductions per person, counted from the seeded karma ledger (data/ledger.ts). */
export const INTRO_HISTORY: Record<string, number> = SEED_INTRO_COUNTS;

const hash01 = (s: string) => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
  return ((x >>> 0) % 10000) / 10000;
};

/**
 * Stand-in for how comfortable `from` would feel reaching out to `to`, used where no real answer
 * exists yet. Deterministic and directional: from→to and to→from differ. Never displayed.
 */
export function simulatedComfort(from: string, to: string, tieStrength: number): number {
  const base = tieStrength * 15 + 12;
  const swing = (hash01(`${from}>${to}`) - 0.5) * 30;
  return Math.min(100, Math.max(0, Math.round(base + swing)));
}
