/**
 * Demo karma. Every number here is ILLUSTRATIVE: these are not finalized product rules,
 * and none of it is connected to the real Pipeline Challenge or any database.
 */
import { ENTERPRISE } from '../lib/mode';
import { ENT_BASE_KARMA, ENT_HELP_REQUESTS } from './enterprise';

export type HelpKind = 'answer' | 'intro' | 'referral';

export const KARMA_VALUES: Record<HelpKind, { points: number; label: string; verb: string }> = {
  answer: { points: 10, label: 'Helpful answer', verb: 'Answer' },
  intro: { points: 25, label: 'Successful introduction', verb: 'Introduce' },
  referral: { points: 40, label: 'Completed referral', verb: 'Refer' },
};

export interface HelpRequest {
  id: string;
  /** The Updates post this request appears as. */
  postId: string;
  pipeline: string;
  kind: HelpKind;
  asker: string;
  /** For introductions: the person John would introduce the asker to. */
  connect?: string;
  /** For referrals: the organisation. */
  org?: string;
  /** What the helper sends (editable in the sheet). */
  draft: string;
  /** Shown when the asker confirms. */
  thanks: string;
  /** Short line for the "thank you" activity post. */
  thankPost: string;
}

const UNI_HELP_REQUESTS: HelpRequest[] = [
  { id: 'r-owen', postId: 'h1', pipeline: 'baseball', kind: 'answer', asker: 'owen',
    draft: 'Start with one intro economics course and one class you are just curious about. Give yourself a semester to see if it clicks. Baseball is manageable if you plan problem sets around travel days. Happy to talk it through over lunch.',
    thanks: 'Owen marked your answer helpful.',
    thankPost: 'Thank you, John Harvard, for the honest advice on choosing economics courses around the season.' },
  { id: 'r-aisha', postId: 'h2', pipeline: 'intern', kind: 'answer', asker: 'aisha',
    draft: 'Be ready to talk about the projects you worked on and what you learned from your team. Ask your mentor for feedback now, while it is fresh. I am glad to share how my own conversation went.',
    thanks: 'Aisha marked your answer helpful.',
    thankPost: 'Thank you, John Harvard, for walking me through what to expect in the return-offer conversations.' },
  { id: 'r-hannah', postId: 'h3', pipeline: 'dunster', kind: 'intro', asker: 'hannah', connect: 'olivia',
    draft: 'Hi Olivia, meet Hannah Weiss (Dunster, now at Google). She is curious about aerospace software and would love to hear what your summer on the propulsion team at SpaceX was like. Would you be open to a quick chat?',
    thanks: 'Hannah and Olivia connected.',
    thankPost: 'Thank you, John Harvard, for introducing me to Olivia Chen. We are talking next week.' },
  { id: 'r-sofia', postId: 'h4', pipeline: 'es139', kind: 'intro', asker: 'sofia', connect: 'priya',
    draft: 'Hi Priya, meet Sofia Marino from ES 139. She is exploring early-stage venture, and I thought of your work as a Venture Fellow. Would you be open to saying hello?',
    thanks: 'Sofia and Priya connected.',
    thankPost: 'Thank you, John Harvard, for the introduction to Priya Raman. It was a great first conversation.' },
  { id: 'r-benji', postId: 'h5', pipeline: 'college', kind: 'referral', asker: 'benji', org: 'Goldman Sachs',
    draft: 'I interned on the Goldman Sachs analyst team this summer and would be glad to refer Benji Aronson for Summer 2027. He works hard, thinks clearly, and represents Dunster on the Undergraduate Council.',
    thanks: 'The referral was confirmed by Goldman Sachs recruiting.',
    thankPost: 'Thank you, John Harvard, for referring me to the Goldman Sachs analyst program.' },
];

export const HELP_REQUESTS: HelpRequest[] = ENTERPRISE ? ENT_HELP_REQUESTS : UNI_HELP_REQUESTS;

export const REQUESTS_BY_POST = Object.fromEntries(HELP_REQUESTS.map((r) => [r.postId, r]));

/** John's starting karma and every Pipeline's starting total. */
export const JOHN_KARMA = 85;

const UNI_BASE_KARMA: Record<string, number> = {
  hfin: 2410, goldman: 2225, college: 2190, dunster: 1840, baseball: 1835, google: 1770, es139: 1755,
  hventure: 1660, chess: 1520, spacex: 1440, jpm: 1390, redbird: 1275, intern: 1268,
};

export const BASE_PIPELINE_KARMA: Record<string, number> = ENTERPRISE ? ENT_BASE_KARMA : UNI_BASE_KARMA;

/** Prior contributions by John that already count in his starting karma. */
const UNI_STARTING_LOG: { label: string; pipeline: string; points: number }[] = [
  { label: 'Answered a question about summer recruiting', pipeline: 'intern', points: 10 },
  { label: 'Introduced two teammates', pipeline: 'baseball', points: 25 },
  { label: 'Helpful answer on choosing a house', pipeline: 'dunster', points: 10 },
];

export const STARTING_LOG: { label: string; pipeline: string; points: number }[] = ENTERPRISE
  ? [
      { label: 'Answered a question about enterprise security reviews', pipeline: 'mycompany', points: 10 },
      { label: 'Introduced two partners', pipeline: 'partners', points: 25 },
      { label: 'Helpful answer on channel strategy', pipeline: 'gtm', points: 10 },
    ]
  : UNI_STARTING_LOG;

export function rankOf(totals: Record<string, number>, id: string): number {
  const order = Object.entries(totals).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return order.findIndex(([k]) => k === id) + 1;
}
