import type { Visibility } from '../types';

/**
 * SYNTHETIC local-development dataset. Every person, organisation and community here is fictional.
 * It exists only so the UI can be built against realistic shapes; it is never sent anywhere.
 * Domains use the reserved `.example` TLD.
 */

export interface SeedOrg { id: string; kind: 'university' | 'enterprise'; name: string; slug: string; domains: string[]; budget: number; per_member_cap: number }
export interface SeedCommunity {
  id: string; org_id: string | null; name: string; slug: string; hue: number; blurb: string;
  visibility: 'public' | 'org' | 'invite'; join_policy: 'open' | 'domain' | 'request' | 'invite';
}
export interface SeedPerson {
  key: string; name: string; headline: string; email: string; discoverable: Visibility;
  communities: string[]; roles?: Record<string, 'moderator' | 'owner'>;
}

export const ORGS: SeedOrg[] = [
  { id: 'org-halden', kind: 'university', name: 'Halden University', slug: 'halden', domains: ['halden.example'], budget: 1500, per_member_cap: 120 },
  { id: 'org-northgate', kind: 'enterprise', name: 'Northgate', slug: 'northgate', domains: ['northgate.example'], budget: 2000, per_member_cap: 150 },
];

export const COMMUNITIES: SeedCommunity[] = [
  { id: 'c-halden', org_id: 'org-halden', name: 'Halden University', slug: 'halden', hue: 228, blurb: 'Students, staff and alumni of Halden.', visibility: 'org', join_policy: 'domain' },
  { id: 'c-rowing', org_id: 'org-halden', name: 'Halden Rowing', slug: 'halden-rowing', hue: 196, blurb: 'Current rowers, coaches and the alumni boathouse.', visibility: 'org', join_policy: 'open' },
  { id: 'c-founders', org_id: 'org-halden', name: 'Halden Founders Circle', slug: 'halden-founders', hue: 268, blurb: 'Halden people building companies, and the people who back them.', visibility: 'org', join_policy: 'request' },
  { id: 'c-northgate', org_id: 'org-northgate', name: 'Northgate', slug: 'northgate', hue: 210, blurb: 'Everyone at Northgate.', visibility: 'org', join_policy: 'domain' },
  { id: 'c-product', org_id: 'org-northgate', name: 'Northgate Product Guild', slug: 'northgate-product', hue: 160, blurb: 'Product, design and research across Northgate.', visibility: 'org', join_policy: 'open' },
  { id: 'c-insights', org_id: 'org-northgate', name: 'Northgate Insights Circle', slug: 'northgate-insights', hue: 288, blurb: 'Analysts and researchers sharing methods across Northgate.', visibility: 'org', join_policy: 'request' },
  { id: 'c-climate', org_id: null, name: 'Climate Builders', slug: 'climate-builders', hue: 140, blurb: 'Operators, engineers and investors working on climate.', visibility: 'public', join_policy: 'open' },
  { id: 'c-fintech', org_id: null, name: 'Fintech Operators', slug: 'fintech-operators', hue: 36, blurb: 'People running finance products, from seed to scale.', visibility: 'public', join_policy: 'open' },
];

const H = 'c-halden', R = 'c-rowing', F = 'c-founders', N = 'c-northgate', P = 'c-product', C = 'c-climate', X = 'c-fintech';

/** The signed-in persona for "Continue with Google" on the local backend. */
export const YOU_KEY = 'jordan-lee';

export const PEOPLE: SeedPerson[] = [
  { key: 'jordan-lee', name: 'Jordan Lee', headline: 'Product analyst at Northgate · Halden ’24', email: 'jordan@northgate.example', discoverable: 'community', communities: [H, R, N, P, C] },
  { key: 'priya-raman', name: 'Priya Raman', headline: 'Senior product manager at Northgate', email: 'priya@northgate.example', discoverable: 'community', communities: [N, P, H, X] },
  { key: 'marcus-bell', name: 'Marcus Bell', headline: 'Head coach, Halden Rowing', email: 'marcus@halden.example', discoverable: 'community', communities: [H, R], roles: { [R]: 'owner' } },
  { key: 'aiko-tanaka', name: 'Aiko Tanaka', headline: 'Engineering manager at Northgate', email: 'aiko@northgate.example', discoverable: 'community', communities: [N, P, C] },
  { key: 'daniel-okafor', name: 'Daniel Okafor', headline: 'Founder at Gridline Energy', email: 'daniel@halden.example', discoverable: 'network', communities: [H, F, C] },
  { key: 'sofia-marquez', name: 'Sofia Márquez', headline: 'Analyst at Ridgefield Capital · Halden ’23', email: 'sofia@halden.example', discoverable: 'community', communities: [H, R, X] },
  { key: 'ethan-brooks', name: 'Ethan Brooks', headline: 'Computer science student, Halden ’25', email: 'ethan@halden.example', discoverable: 'community', communities: [H, R, F] },
  { key: 'lena-fischer', name: 'Lena Fischer', headline: 'Director of partnerships at Northgate', email: 'lena@northgate.example', discoverable: 'community', communities: [N, X] },
  { key: 'omar-haddad', name: 'Omar Haddad', headline: 'Staff engineer at Northgate', email: 'omar@northgate.example', discoverable: 'community', communities: [N, P] },
  { key: 'grace-kim', name: 'Grace Kim', headline: 'Career advisor at Halden', email: 'grace@halden.example', discoverable: 'community', communities: [H, F] },
  { key: 'rafael-costa', name: 'Rafael Costa', headline: 'Climate policy fellow', email: 'rafael@halden.example', discoverable: 'community', communities: [C, H] },
  { key: 'nadia-petrova', name: 'Nadia Petrova', headline: 'VP product at Lumen Health', email: 'nadia@lumen.example', discoverable: 'network', communities: [C] },
  { key: 'theo-nakamura', name: 'Theo Nakamura', headline: 'Head of design at Lumen Health', email: 'theo@lumen.example', discoverable: 'network', communities: [C] },
  { key: 'mira-castellanos', name: 'Mira Castellanos', headline: 'Partner at Tidewater Ventures', email: 'mira@tidewater.example', discoverable: 'network', communities: [F, X] },
  { key: 'samuel-adeyemi', name: 'Samuel Adeyemi', headline: 'Data scientist at Northgate', email: 'samuel@northgate.example', discoverable: 'community', communities: [N, P, H] },
  { key: 'hannah-weiss', name: 'Hannah Weiss', headline: 'Product lead at Cobalt · Halden ’22', email: 'hannah@halden.example', discoverable: 'community', communities: [H, R, X] },
  { key: 'kofi-mensah', name: 'Kofi Mensah', headline: 'Operations lead at Gridline Energy', email: 'kofi@gridline.example', discoverable: 'community', communities: [C] },
  { key: 'isabel-duarte', name: 'Isabel Duarte', headline: 'Professor of economics at Halden', email: 'isabel@halden.example', discoverable: 'community', communities: [H, F] },
  { key: 'wei-zhang', name: 'Wei Zhang', headline: 'Finance manager at Northgate', email: 'wei@northgate.example', discoverable: 'community', communities: [N, X] },
  { key: 'chloe-martin', name: 'Chloe Martin', headline: 'Technical recruiter at Northgate', email: 'chloe@northgate.example', discoverable: 'community', communities: [N] },
  { key: 'arjun-mehta', name: 'Arjun Mehta', headline: 'Founder at Ledgerly', email: 'arjun@halden.example', discoverable: 'network', communities: [F, X, H] },
  { key: 'zara-ahmed', name: 'Zara Ahmed', headline: 'Rower and economics student, Halden ’24', email: 'zara@halden.example', discoverable: 'community', communities: [H, R] },
  { key: 'lucas-moreau', name: 'Lucas Moreau', headline: 'Principal at Tidewater Ventures', email: 'lucas@tidewater.example', discoverable: 'network', communities: [X] },
  { key: 'elena-rossi', name: 'Elena Rossi', headline: 'Head of sustainability at Northgate', email: 'elena@northgate.example', discoverable: 'community', communities: [N, C] },
  { key: 'ben-carter', name: 'Ben Carter', headline: 'Economics student, Halden ’26', email: 'ben@halden.example', discoverable: 'community', communities: [H, F] },
  { key: 'maya-johnson', name: 'Maya Johnson', headline: 'Product designer at Lumen Health', email: 'maya@lumen.example', discoverable: 'community', communities: [C] },
  { key: 'tomas-herrera', name: 'Tomás Herrera', headline: 'Engineer at Gridline Energy · Halden ’20', email: 'tomas@halden.example', discoverable: 'community', communities: [H, C] },
  { key: 'yuki-sato', name: 'Yuki Sato', headline: 'Design lead at Northgate', email: 'yuki@northgate.example', discoverable: 'community', communities: [N, P] },
  { key: 'amara-nwosu', name: 'Amara Nwosu', headline: 'CFO at Ledgerly', email: 'amara@ledgerly.example', discoverable: 'community', communities: [X] },
  { key: 'jonah-price', name: 'Jonah Price', headline: 'Captain, Halden Rowing', email: 'jonah@halden.example', discoverable: 'community', communities: [H, R], roles: { [R]: 'moderator' } },
  { key: 'fatima-zahra', name: 'Fatima Zahra', headline: 'Organiser, Climate Builders', email: 'fatima@climate.example', discoverable: 'community', communities: [C], roles: { [C]: 'owner' } },
  { key: 'oliver-grant', name: 'Oliver Grant', headline: 'Sales director at Northgate', email: 'oliver@northgate.example', discoverable: 'community', communities: [N, X] },
  { key: 'ines-laurent', name: 'Inès Laurent', headline: 'Strategy consultant · Halden ’21', email: 'ines@halden.example', discoverable: 'community', communities: [H, X] },
  { key: 'kai-andersen', name: 'Kai Andersen', headline: 'Engineer at Lumen Health', email: 'kai@lumen.example', discoverable: 'community', communities: [C] },
  { key: 'ruth-abebe', name: 'Ruth Abebe', headline: 'Lead, Halden Founders Circle', email: 'ruth@halden.example', discoverable: 'community', communities: [H, F], roles: { [F]: 'owner' } },
  { key: 'diego-silva', name: 'Diego Silva', headline: 'Product Guild host at Northgate', email: 'diego@northgate.example', discoverable: 'community', communities: [N, P], roles: { [P]: 'moderator' } },
  { key: 'leah-cohen', name: 'Leah Cohen', headline: 'Research assistant · Halden ’23', email: 'leah@halden.example', discoverable: 'community', communities: [H, C] },
  { key: 'victor-osei', name: 'Victor Osei', headline: 'Partner at Ridgefield Capital', email: 'victor@ridgefield.example', discoverable: 'network', communities: [X] },
  { key: 'noor-khalil', name: 'Noor Khalil', headline: 'Rower and biology student, Halden ’25', email: 'noor@halden.example', discoverable: 'community', communities: [H, R] },
  { key: 'paul-novak', name: 'Paul Novak', headline: 'Legal counsel at Northgate', email: 'paul@northgate.example', discoverable: 'private', communities: [N] },
  { key: 'selin-kaya', name: 'Selin Kaya', headline: 'Head of talent at Tidewater Ventures', email: 'selin@tidewater.example', discoverable: 'network', communities: [X] },
];

/** Memberships added after the background graph is generated (moderation queue and a community Jordan owns). */
export const LATE_MEMBERS: { key: string; community: string; status: 'active' | 'pending'; role?: 'member' | 'moderator' | 'owner'; daysAgo?: number }[] = [
  { key: 'jordan-lee', community: 'c-insights', status: 'active', role: 'owner' },
  { key: 'wei-zhang', community: 'c-insights', status: 'active' },
  { key: 'lena-fischer', community: 'c-insights', status: 'active' },
  { key: 'omar-haddad', community: 'c-insights', status: 'pending', daysAgo: 1.5 },
  { key: 'chloe-martin', community: 'c-insights', status: 'pending', daysAgo: 0.5 },
];

/** [rater, ratee, comfort, closeness, consent]. Hand-placed edges that make interesting, diverse routes. */
export type SeedEdge = [string, string, number | null, 1 | 2 | 3 | 4 | 5 | null, Visibility, boolean?];
export const KEY_EDGES: SeedEdge[] = [
  // Jordan's own private classifications
  ['jordan-lee', 'priya-raman', 82, 4, 'community'],
  ['jordan-lee', 'aiko-tanaka', 68, 3, 'community'],
  ['jordan-lee', 'zara-ahmed', 74, 4, 'network'],
  ['jordan-lee', 'marcus-bell', 46, 3, 'community'],
  ['jordan-lee', 'samuel-adeyemi', 60, 3, 'community'],
  ['jordan-lee', 'elena-rossi', 38, 2, 'private'],
  ['jordan-lee', 'omar-haddad', 55, 2, 'community', true],
  ['jordan-lee', 'fatima-zahra', 52, 2, 'community'],
  ['jordan-lee', 'yuki-sato', null, 2, 'community'],
  // Towards Mira Castellanos (Tidewater): four genuinely different first hops
  ['priya-raman', 'lena-fischer', 78, 4, 'community'],
  ['lena-fischer', 'lucas-moreau', 72, 3, 'network'],
  ['lucas-moreau', 'mira-castellanos', 90, 5, 'network'],
  ['aiko-tanaka', 'daniel-okafor', 70, 3, 'network'],
  ['daniel-okafor', 'mira-castellanos', 76, 3, 'network'],
  ['zara-ahmed', 'sofia-marquez', 80, 4, 'community'],
  ['sofia-marquez', 'lucas-moreau', 58, 2, 'network'],
  ['marcus-bell', 'ethan-brooks', 72, 4, 'community'],
  ['ethan-brooks', 'arjun-mehta', 66, 3, 'community'],
  ['arjun-mehta', 'mira-castellanos', 84, 4, 'network'],
  ['zara-ahmed', 'hannah-weiss', 64, 3, 'community'],
  ['hannah-weiss', 'selin-kaya', 62, 3, 'network'],
  ['priya-raman', 'arjun-mehta', 40, 2, 'network'],
  // Towards Theo Nakamura (Lumen Health)
  ['aiko-tanaka', 'maya-johnson', 74, 4, 'network'],
  ['maya-johnson', 'theo-nakamura', 88, 5, 'network'],
  ['fatima-zahra', 'kai-andersen', 70, 3, 'community'],
  ['kai-andersen', 'theo-nakamura', 68, 3, 'network'],
  ['elena-rossi', 'nadia-petrova', 66, 3, 'network'],
  ['nadia-petrova', 'theo-nakamura', 80, 4, 'network'],
  ['samuel-adeyemi', 'elena-rossi', 72, 3, 'community'],
  // Towards Victor Osei and Selin Kaya
  ['sofia-marquez', 'victor-osei', 86, 5, 'network'],
  ['lena-fischer', 'selin-kaya', 54, 2, 'network'],
  ['wei-zhang', 'victor-osei', 60, 3, 'network'],
  ['priya-raman', 'wei-zhang', 66, 3, 'community'],
  // People who would route through Jordan (so Jordan's inbox has real requests)
  ['ben-carter', 'jordan-lee', 58, 2, 'community'],
  ['hannah-weiss', 'zara-ahmed', 70, 3, 'community'],
  ['zara-ahmed', 'jordan-lee', 76, 4, 'community'],
  ['priya-raman', 'jordan-lee', 80, 4, 'community'],
  ['ethan-brooks', 'jordan-lee', 62, 3, 'community'],
  ['jordan-lee', 'ruth-abebe', null, null, 'private'],
];
