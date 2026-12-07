import { describe, expect, it } from 'vitest';
import { COMFORT_BANDS, comfortLabel, describeEntry, simulatedComfort } from './comfort';

describe('comfort bands', () => {
  it('maps band edges to the right words', () => {
    const cases: [number, string][] = [
      [0, 'Not comfortable'], [14, 'Not comfortable'],
      [15, 'Slightly comfortable'], [34, 'Slightly comfortable'],
      [35, 'Somewhat comfortable'], [54, 'Somewhat comfortable'],
      [55, 'Comfortable'], [74, 'Comfortable'],
      [75, 'Very comfortable'], [100, 'Very comfortable'],
    ];
    for (const [v, label] of cases) expect(comfortLabel(v), String(v)).toBe(label);
  });

  it('covers every whole value 0–100 exactly once (the dial only emits integers)', () => {
    for (let v = 0; v <= 100; v++) {
      expect(COMFORT_BANDS.filter((b) => v >= b.min && v <= b.max), String(v)).toHaveLength(1);
    }
  });

  it('describes skipped, unknown and missing answers in words, never numbers', () => {
    expect(describeEntry(undefined)).toBe('Not rated yet');
    expect(describeEntry({ kind: 'skipped' })).toBe('Skipped for now');
    expect(describeEntry({ kind: 'unknown' })).toBe('You said you do not know them');
    expect(describeEntry({ kind: 'rated', value: 80 })).toBe('Very comfortable');
    expect(describeEntry({ kind: 'rated', value: 0 })).toBe('Not comfortable'); // 0 is a real answer
  });

  it('simulated comfort is deterministic, directional and clamped to 0–100', () => {
    expect(simulatedComfort('a', 'b', 3)).toBe(simulatedComfort('a', 'b', 3));
    const pairs = [['ryan', 'marcus'], ['priya', 'sofia'], ['amara', 'maya'], ['jake', 'wes']];
    expect(pairs.some(([a, b]) => simulatedComfort(a, b, 4) !== simulatedComfort(b, a, 4))).toBe(true);
    for (let s = 0; s <= 5; s++) {
      const v = simulatedComfort('x', `y${s}`, s);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });
});
