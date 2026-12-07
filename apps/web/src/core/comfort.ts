import type { Band } from '../api/types';

/**
 * Comfort is private and directional (0–100), and is only ever shown to its owner as words.
 * The bands follow the contract's `Band` type.
 */
export const BANDS: { band: Exclude<Band, 'unrated'>; min: number; max: number; label: string; value: number }[] = [
  { band: 'not_comfortable', min: 0, max: 14, label: 'Not comfortable', value: 8 },
  { band: 'somewhat', min: 15, max: 49, label: 'Somewhat comfortable', value: 35 },
  { band: 'comfortable', min: 50, max: 79, label: 'Comfortable', value: 65 },
  { band: 'very_comfortable', min: 80, max: 100, label: 'Very comfortable', value: 90 },
];

export function bandOf(comfort: number | null | undefined): Band {
  if (comfort === null || comfort === undefined) return 'unrated';
  return BANDS.find((b) => comfort >= b.min && comfort <= b.max)?.band ?? 'unrated';
}

export function bandLabel(band: Band): string {
  return band === 'unrated' ? 'Not rated' : BANDS.find((b) => b.band === band)!.label;
}

export const comfortQuestion = (first: string) => `How comfortable would you feel asking ${first} for help?`;
export const PRIVACY_LINE = 'Only you can see this. It helps Pipeline pick routes you would actually use.';
