import { KARMA_VALUES, BASE_PIPELINE_KARMA } from './karma';
import { JOHN_ID, PEOPLE, PEOPLE_BY_ID } from './people';
import type { Person } from './types';
import { ENTERPRISE } from '../lib/mode';
import { COMPANY, ENT_INTRO_TARGETS } from './enterprise';

/** The id of whoever sponsors the protagonist's networking: Harvard in the university demo, the employer in the enterprise demo. */
export const SPONSOR_ID = ENTERPRISE ? COMPANY.id : 'harvard';

/**
 * The simulated karma ledger. Everything the demo shows about karma is DERIVED from this list of
 * completed-help transfers, never kept as an independent number:
 *
 *  - Lifetime karma earned (public)  = transfers where the person is the helper.
 *  - Karma balance (private)         = lifetime earned, minus help they paid for from their OWN balance, minus holds.
 *  - Contribution history            = transfers where they helped or were helped (value is tracked, never ranked).
 *  - Collective Pipeline karma       = transfers attributed to that Pipeline (each to exactly one).
 *  - Institutional reserve use       = transfers funded by that institution, plus its pending holds.
 *
 * Every transfer names its funding source. All of this is fictional and simulated.
 */

export type Funding =
  | { kind: 'institution'; id: string }
  | { kind: 'personal'; person: string }
  /** Earlier community activity summarised so Pipeline totals keep their history. Never a person's earnings. */
  | { kind: 'archive' };

export type HelpType = 'answer' | 'intro' | 'referral' | 'conversation' | 'archive';
export type Membership = 'institution' | 'independent';

export interface Transfer {
  id: string;
  type: HelpType;
  /** Who earned the karma (null for archived community activity). */
  helper: string | null;
  /** Who received the help. */
  receivers: string[];
  /** Each contribution is attributed to exactly one Pipeline, so it is never counted twice. */
  pipeline: string;
  value: number;
  funding: Funding;
  /** What the help was, e.g. "Introduction to Zoe Hammond". */
  note: string;
  /** The request or help item this settled, used to prevent duplicates. */
  ref?: string;
  fresh: boolean;
}

/** Hand-set intro counts per person, kept from the original demo; the seeded history reproduces them exactly. */
const UNI_INTRO_TARGETS: Record<string, number> = {
  natalie: 7, marcus: 6, lauren: 6, victor: 5, jamal: 5, jake: 5, diane: 5, hannah: 4, priya: 4, amara: 4, julia: 4,
  ryan: 3, greg: 3, sam: 3, emily: 3, wes: 3, raj: 3, olivia: 2, kevin: 2, tyler: 2, grace: 2, alexei: 2,
  ivy: 1, samir: 1, daniel: 1,
};

const INTRO_TARGETS = ENTERPRISE ? ENT_INTRO_TARGETS : UNI_INTRO_TARGETS;

const hash01 = (s: string) => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
  return ((x >>> 0) % 10000) / 10000;
};
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Undergraduates and recent graduates are funded by their institution; everyone else pays with their own karma. */
export const institutionOf = (p: Person): string | null =>
  ENTERPRISE ? (p.org === 'Northgate Security' ? COMPANY.id : null) :
  p.kind === 'undergrad' || p.kind === 'recent-grad' ? (p.org.toLowerCase().includes('harvard') ? 'harvard' : slug(p.org)) : null;

export function fundingOf(person: string, membership: Membership = 'institution'): Funding {
  if (person === JOHN_ID) return membership === 'independent' ? { kind: 'personal', person } : { kind: 'institution', id: SPONSOR_ID };
  const inst = institutionOf(PEOPLE_BY_ID[person]);
  return inst ? { kind: 'institution', id: inst } : { kind: 'personal', person };
}

const VALUE: Record<Exclude<HelpType, 'archive'>, number> = {
  answer: KARMA_VALUES.answer.points, intro: KARMA_VALUES.intro.points, referral: KARMA_VALUES.referral.points, conversation: 10,
};

const sharedOf = (a: string, b: string) => (PEOPLE_BY_ID[a]?.pipelines ?? []).filter((x) => (PEOPLE_BY_ID[b]?.pipelines ?? []).includes(x));

/** John's own history. 85 earned in total; 50 of help received, paid by his university or (independent) by himself. */
function johnSeed(membership: Membership): Transfer[] {
  const f = (person: string) => fundingOf(person, membership);
  const t = (id: string, type: Exclude<HelpType, 'archive'>, helper: string, receivers: string[], pipeline: string, note: string, funding: Funding): Transfer =>
    ({ id, type, helper, receivers, pipeline, value: VALUE[type], funding, note, fresh: false });
  if (ENTERPRISE) {
    return [
      t('seed-john-1', 'answer', JOHN_ID, ['tara'], 'mycompany', 'Answered a question about enterprise security reviews', f('tara')),
      t('seed-john-2', 'intro', JOHN_ID, ['dana', 'victor'], 'partners', 'Introduced two partners', f('dana')),
      t('seed-john-3', 'answer', JOHN_ID, ['marcus'], 'gtm', 'Helpful answer on channel strategy', f('marcus')),
      t('seed-john-4', 'referral', JOHN_ID, ['ben'], 'former', 'Referred a former colleague to a new role', f('ben')),
      t('seed-john-r1', 'intro', 'grace', [JOHN_ID], 'former', 'Introduction to Naomi Shah', f(JOHN_ID)),
      t('seed-john-r2', 'intro', 'victor', [JOHN_ID], 'partners', 'Introduction to Anita Rao', f(JOHN_ID)),
    ];
  }
  return [
    t('seed-john-1', 'answer', JOHN_ID, ['mei'], 'intern', 'Answered a question about summer recruiting', f('mei')),
    t('seed-john-2', 'intro', JOHN_ID, ['owen', 'tyler'], 'baseball', 'Introduced two teammates', f('owen')),
    t('seed-john-3', 'answer', JOHN_ID, ['owen'], 'dunster', 'Helpful answer on choosing a house', f('owen')),
    t('seed-john-4', 'referral', JOHN_ID, ['danny'], 'college', 'Referred a teammate to a summer program', f('danny')),
    // Help John has received. The funding source is what differs between membership types.
    t('seed-john-r1', 'intro', 'marcus', [JOHN_ID], 'intern', 'Introduction to Jamal Pierce', f(JOHN_ID)),
    t('seed-john-r2', 'intro', 'olivia', [JOHN_ID], 'dunster', 'Introduction to Victor Hale', f(JOHN_ID)),
  ];
}

/** Everyone else's history: deterministic, built from each person's willingness to help and their Pipelines. */
function othersSeed(): Transfer[] {
  const out: Transfer[] = [];
  const explicit = (id: string) => johnSeed('institution').filter((t) => t.helper === id && t.type === 'intro').length;
  const people = PEOPLE.filter((p) => p.id !== JOHN_ID).sort((a, b) => a.id.localeCompare(b.id));
  for (const p of people) {
    const h = Math.floor(hash01(`n:${p.id}`) * 100);
    const intros = Math.max(0, (INTRO_TARGETS[p.id] ?? 0) - explicit(p.id));
    const extras = p.help === 'high' ? 2 + (h % 3) : p.help === 'medium' ? 1 + (h % 2) : h % 2;
    const pool = people.filter((q) => q.id !== p.id && sharedOf(p.id, q.id).length > 0);
    if (!pool.length) continue;
    for (let i = 0; i < intros + extras; i++) {
      const type: Exclude<HelpType, 'archive'> = i < intros ? 'intro'
        : (p.kind === 'professional' || p.kind === 'alumni') && hash01(`k:${p.id}:${i}`) < 0.34 ? 'referral' : 'answer';
      const r = pool[Math.floor(hash01(`r:${p.id}:${i}`) * pool.length)];
      // Prefer the specific community (a team, house, or club) over the all-campus Pipeline.
      const all = sharedOf(p.id, r.id);
      const shared = all.filter((x) => x !== 'college').length ? all.filter((x) => x !== 'college') : all;
      out.push({
        id: `seed-${p.id}-${i}`, type, helper: p.id, receivers: [r.id], value: VALUE[type], fresh: false,
        pipeline: shared[Math.floor(hash01(`p:${p.id}:${i}`) * shared.length)],
        funding: fundingOf(r.id), note: { answer: 'Helpful answer', intro: 'Introduction', referral: 'Referral', conversation: 'Conversation' }[type],
      });
    }
  }
  return out;
}

const OTHERS = othersSeed();

/** The opening history for each membership type. Identical contributions; only John's funding source differs. */
export function seedFor(membership: Membership): Transfer[] {
  const modeled = [...johnSeed(membership), ...OTHERS];
  const used: Record<string, number> = {};
  modeled.forEach((t) => { used[t.pipeline] = (used[t.pipeline] ?? 0) + t.value; });
  const archive: Transfer[] = Object.entries(BASE_PIPELINE_KARMA).map(([pipeline, base]) => ({
    id: `seed-archive-${pipeline}`, type: 'archive', helper: null, receivers: [], pipeline,
    value: Math.max(0, base - (used[pipeline] ?? 0)), funding: { kind: 'archive' }, note: 'Earlier community contributions', fresh: false,
  }));
  return [...modeled, ...archive];
}

export const SEEDS: Record<Membership, Transfer[]> = { institution: seedFor('institution'), independent: seedFor('independent') };

/** Intro counts from the seeded history (used for route scoring); matches the original hand-set values. */
export const SEED_INTRO_COUNTS: Record<string, number> = (() => {
  const c: Record<string, number> = {};
  SEEDS.institution.forEach((t) => { if (t.type === 'intro' && t.helper) c[t.helper] = (c[t.helper] ?? 0) + 1; });
  return c;
})();

// ───────────── Selectors ─────────────

export const lifetimeOf = (all: Transfer[], person: string): number =>
  all.reduce((s, t) => s + (t.helper === person ? t.value : 0), 0);

/** Internal only: value of help a person has received. Never shown publicly or as a net score. */
export const receivedValueOf = (all: Transfer[], person: string): number =>
  all.reduce((s, t) => s + (t.receivers.includes(person) ? t.value : 0), 0);

export const membersHelped = (all: Transfer[], person: string): number =>
  new Set(all.filter((t) => t.helper === person).flatMap((t) => t.receivers)).size;

export function contributionsByPipeline(all: Transfer[], person: string): { pipeline: string; count: number; value: number }[] {
  const m: Record<string, { pipeline: string; count: number; value: number }> = {};
  all.filter((t) => t.helper === person).forEach((t) => {
    const e = (m[t.pipeline] ??= { pipeline: t.pipeline, count: 0, value: 0 });
    e.count += 1; e.value += t.value;
  });
  return Object.values(m).sort((a, b) => b.value - a.value || a.pipeline.localeCompare(b.pipeline));
}

/** Collective Pipeline karma: completed contributions only, each attributed once. Reserves and balances never count. */
export function pipelineTotals(all: Transfer[]): Record<string, number> {
  const out: Record<string, number> = {};
  Object.keys(BASE_PIPELINE_KARMA).forEach((k) => { out[k] = 0; });
  all.forEach((t) => { out[t.pipeline] = (out[t.pipeline] ?? 0) + t.value; });
  return out;
}

/** Karma a person has spent from their own balance on help they received. */
export const personalSpend = (all: Transfer[], person: string): number =>
  all.reduce((s, t) => s + (t.funding.kind === 'personal' && t.funding.person === person ? t.value : 0), 0);

/** Karma balance before holds: what they earned, less what they paid for themselves. */
export const balanceOf = (all: Transfer[], person: string): number => Math.max(0, lifetimeOf(all, person) - personalSpend(all, person));

export const institutionPaidOut = (all: Transfer[], id: string): number =>
  all.reduce((s, t) => s + (t.funding.kind === 'institution' && t.funding.id === id ? t.value : 0), 0);

export function fundingLabel(f: Funding, receiver?: string): string {
  if (f.kind === 'institution') return ENTERPRISE ? `${COMPANY.short} allocation` : f.id === 'harvard' ? 'Harvard sponsorship' : 'an institutional sponsorship';
  if (f.kind === 'personal') return f.person === JOHN_ID ? 'your karma balance' : `${PEOPLE_BY_ID[f.person]?.name.split(' ')[0] ?? 'their'}'s own karma`;
  return receiver ? 'earlier activity' : 'earlier community activity';
}
