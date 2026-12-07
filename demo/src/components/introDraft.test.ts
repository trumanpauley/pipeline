import { describe, expect, it } from 'vitest';
import { introDraft } from './IntroSheet';

describe('intro draft (university)', () => {
  it('one intermediary: asks them to introduce John to the target', () => {
    const d = introDraft('camille', ['ryan']);
    expect(d).toMatch(/^Hi Ryan, I would love to meet Camille\. Would you be open to introducing us\?/);
    expect(d).not.toContain('undefined');
  });
  it('two intermediaries: names the next person in the chain', () => {
    const d = introDraft('maya', ['ryan', 'amara']);
    expect(d).toContain('Hi Ryan,');
    expect(d).toContain('I believe you could connect me through Amara.');
  });
  it('uses no gendered pronouns', () => {
    for (const d of [introDraft('camille', ['ryan']), introDraft('maya', ['ryan', 'amara'])]) expect(d).not.toMatch(/\b(his|her|he|she)\b/i);
  });
});
