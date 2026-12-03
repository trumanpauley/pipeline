import type { Experience, Help, Notice, Opportunity, Person, PersonKind, Pipeline, Post } from './types';
import type { HelpRequest } from './karma';

/**
 * The ENTERPRISE demo world. Every person, company and event here is FICTIONAL, including Northgate Security
 * and Meridian Financial. It is the same product as the university demo, applied to a company: the protagonist
 * (id 'john', so every existing screen works unchanged) is Morgan Ellis, Chief Revenue Officer at a
 * cybersecurity company, who needs a warm path to the CISO of a prospective customer.
 *
 * The scripted scenario is deterministic: the ONLY person connected to the Meridian CISO is Priya Nair,
 * so the search below always finds the same path: Morgan → Priya → Richard.
 */

/** Karma price of one introduction in the enterprise demo. Change this one number to try other prices. */
export const ENTERPRISE_INTRO_PRICE = 100;
/** Karma the company has allocated for its team's networking (illustrative). */
export const COMPANY_ALLOCATION = 25000;
export const COMPANY = { id: 'northgate', name: 'Northgate Security', short: 'Northgate' };

/** The scripted search. Tap the first suggestion, or type it. */
export const SCRIPTED_QUERY = 'Chief Information Security Officer at Meridian Financial';
export const SCRIPTED_TARGET = 'calloway';

const x = (org: string, title: string, when: string): Experience => ({ org, title, when });
type Row = [id: string, name: string, title: string, org: string, education: string, gradYear: number | null, kind: PersonKind,
  experience: Experience[], pipelines: string[], interests: string[], bond: number, help: Help, location: string, hue: number];

const rows: Row[] = [
  // ───── Me ─────
  ['john', 'Morgan Ellis', 'Chief Revenue Officer', 'Northgate Security', 'Northwestern University, MBA', 2009, 'professional',
    [x('Northgate Security', 'Chief Revenue Officer', '2021–present'), x('Sentinel Networks', 'SVP, Sales', '2015–21'), x('Cobalt Systems', 'Sales Director', '2010–15')],
    ['mycompany', 'leadership', 'gtm', 'former', 'college', 'industry', 'partners'], ['Enterprise security', 'Go-to-market', 'Sailing'], 5, 'high', 'Boston, MA', 218],

  // ───── My Company ─────
  ['priya', 'Priya Nair', 'Senior Software Engineer', 'Northgate Security', 'Georgia Tech, Computer Science', 2014, 'professional',
    [x('Northgate Security', 'Senior Software Engineer', '2022–present'), x('Meridian Financial', 'Senior Security Engineer', '2018–22'), x('Halden Software', 'Software Engineer', '2014–18')],
    ['mycompany', 'meridian'], ['Zero-trust architecture', 'Distributed systems', 'Climbing'], 3, 'high', 'Boston, MA', 330],
  ['sam', 'Sam Whitaker', 'Chief Executive Officer', 'Northgate Security', 'Stanford University, MBA', 2005, 'professional',
    [x('Northgate Security', 'Co-founder & CEO', '2017–present')], ['mycompany', 'leadership', 'industry'], ['Cybersecurity', 'Fundraising'], 5, 'medium', 'Boston, MA', 40],
  ['linda', 'Linda Park', 'Chief Financial Officer', 'Northgate Security', 'Wharton, MBA', 2007, 'professional',
    [x('Northgate Security', 'CFO', '2020–present'), x('Cobalt Systems', 'VP Finance', '2013–20')], ['mycompany', 'leadership'], ['Finance', 'Running'], 4, 'medium', 'Boston, MA', 160],
  ['raj', 'Raj Menon', 'Chief Technology Officer', 'Northgate Security', 'Carnegie Mellon, Computer Science', 2006, 'professional',
    [x('Northgate Security', 'Co-founder & CTO', '2017–present')], ['mycompany', 'leadership'], ['Cryptography', 'Cloud security'], 5, 'high', 'Boston, MA', 265],
  ['chris', 'Chris Donovan', 'VP of Sales', 'Northgate Security', 'Boston College', 2008, 'professional',
    [x('Northgate Security', 'VP of Sales', '2021–present'), x('Sentinel Networks', 'Regional Sales Director', '2015–21')], ['mycompany', 'gtm', 'former'], ['Enterprise sales', 'Hockey'], 5, 'high', 'Boston, MA', 12],
  ['tara', 'Tara Lindqvist', 'Enterprise Account Executive', 'Northgate Security', 'University of Michigan', 2013, 'professional',
    [x('Northgate Security', 'Enterprise Account Executive', '2022–present'), x('Cobalt Systems', 'Account Executive', '2016–22')], ['mycompany', 'gtm', 'former'], ['Financial services', 'Cycling'], 4, 'high', 'New York, NY', 300],
  ['marcus', 'Marcus Boyd', 'Solutions Engineer', 'Northgate Security', 'Purdue University, Computer Engineering', 2015, 'professional',
    [x('Northgate Security', 'Solutions Engineer', '2022–present')], ['mycompany', 'gtm'], ['Security architecture', 'Basketball'], 4, 'medium', 'Chicago, IL', 20],
  ['dana', 'Dana Ortiz', 'Head of Partnerships', 'Northgate Security', 'Northwestern University', 2011, 'professional',
    [x('Northgate Security', 'Head of Partnerships', '2022–present'), x('Sentinel Networks', 'Alliances Manager', '2016–22')], ['mycompany', 'gtm', 'partners', 'college'], ['Channel strategy', 'Travel'], 4, 'high', 'Austin, TX', 190],
  ['wei', 'Wei Zhang', 'Staff Software Engineer', 'Northgate Security', 'UC Berkeley, EECS', 2012, 'professional',
    [x('Northgate Security', 'Staff Software Engineer', '2019–present')], ['mycompany'], ['Detection engineering', 'Go'], 2, 'medium', 'Seattle, WA', 205],
  ['omar', 'Omar Haddad', 'Security Researcher', 'Northgate Security', 'University of Waterloo', 2016, 'professional',
    [x('Northgate Security', 'Security Researcher', '2021–present')], ['mycompany'], ['Threat research', 'Chess'], 2, 'medium', 'Toronto, ON', 150],

  // ───── Former employers, alumni, industry, partners ─────
  ['grace', 'Grace Holloway', 'VP of Sales', 'Sentinel Networks', 'Northwestern University, MBA', 2009, 'professional',
    [x('Sentinel Networks', 'VP of Sales', '2019–present'), x('Cobalt Systems', 'Sales Director', '2011–19')], ['former', 'college', 'industry'], ['Enterprise sales', 'Tennis'], 4, 'high', 'Boston, MA', 85],
  ['ben', 'Ben Archer', 'Regional Director', 'Cobalt Systems', 'Ohio State University', 2007, 'professional',
    [x('Cobalt Systems', 'Regional Director', '2016–present')], ['former'], ['Channel sales', 'Golf'], 3, 'medium', 'Columbus, OH', 100],
  ['naomi', 'Naomi Shah', 'Partner', 'Brightwave Ventures', 'Northwestern University, MBA', 2009, 'professional',
    [x('Brightwave Ventures', 'Partner', '2018–present')], ['college', 'industry'], ['Cybersecurity investing', 'Pottery'], 3, 'high', 'San Francisco, CA', 280],
  ['ted', 'Ted Brandt', 'Managing Director', 'Halcyon Capital', 'Northwestern University', 2004, 'professional',
    [x('Halcyon Capital', 'Managing Director', '2015–present')], ['college'], ['Growth equity'], 2, 'low', 'New York, NY', 55],
  ['helen', 'Helen Okafor', 'Chief Information Security Officer', 'Harbor Bank', 'MIT, Electrical Engineering', 2003, 'professional',
    [x('Harbor Bank', 'Chief Information Security Officer', '2020–present')], ['industry', 'harbor', 'ciso'], ['Financial-services security', 'Marathon running'], 3, 'medium', 'Charlotte, NC', 350],
  ['paul', 'Paul Reyes', 'Principal Analyst', 'Fortis Research', 'University of Texas, Economics', 2010, 'professional',
    [x('Fortis Research', 'Principal Analyst', '2018–present')], ['industry'], ['Security market research'], 3, 'medium', 'Austin, TX', 125],
  ['victor', 'Victor Lang', 'Director of Alliances', 'Stratus Cloud', 'Duke University', 2009, 'professional',
    [x('Stratus Cloud', 'Director of Alliances', '2020–present')], ['partners', 'stratus'], ['Cloud marketplaces', 'Skiing'], 4, 'high', 'Seattle, WA', 235],
  ['anita', 'Anita Rao', 'Channel Chief', 'Orbit Systems Integrators', 'Rice University', 2008, 'professional',
    [x('Orbit Systems Integrators', 'Channel Chief', '2019–present')], ['partners'], ['Partner programs', 'Cooking'], 3, 'medium', 'Houston, TX', 15],

  // ───── Meridian Financial (not in my Pipelines) ─────
  ['calloway', 'Richard Calloway', 'Chief Information Security Officer', 'Meridian Financial', 'Columbia University, MS Information Security', 2004, 'professional',
    [x('Meridian Financial', 'Chief Information Security Officer', '2019–present'), x('Fortis Bank', 'Director of Security Engineering', '2011–19')],
    ['meridian', 'ciso'], ['Zero-trust', 'Third-party risk', 'Rowing'], 0, 'low', 'New York, NY', 205],
  ['hannah', 'Hannah Brooks', 'VP of Procurement', 'Meridian Financial', 'NYU Stern, MBA', 2010, 'professional',
    [x('Meridian Financial', 'VP of Procurement', '2020–present')], ['meridian'], ['Vendor management'], 0, 'low', 'New York, NY', 30],
  ['greg', 'Greg Sato', 'Director of IT Risk', 'Meridian Financial', 'Rutgers University', 2009, 'professional',
    [x('Meridian Financial', 'Director of IT Risk', '2017–present')], ['meridian'], ['Risk management', 'Photography'], 0, 'low', 'Jersey City, NJ', 175],
];

export const ENT_PEOPLE: Person[] = rows.map(
  ([id, name, title, org, education, gradYear, kind, experience, pipelines, interests, bond, help, location, hue]) => ({
    id, name, title, org, education, gradYear, kind, experience, pipelines, interests, bond, help, location, hue,
  }),
);

export const ENT_TIES: [string, string, number][] = [
  // The scripted path: Priya is the only person tied to the Meridian CISO.
  ['priya', 'calloway', 4], ['priya', 'greg', 2], ['hannah', 'greg', 3],
  ['priya', 'raj', 4], ['priya', 'wei', 4], ['priya', 'omar', 3], ['priya', 'chris', 2],
  ['raj', 'sam', 5], ['raj', 'wei', 4], ['sam', 'linda', 4], ['sam', 'chris', 4], ['sam', 'naomi', 3],
  ['chris', 'tara', 5], ['chris', 'marcus', 4], ['tara', 'marcus', 4], ['chris', 'dana', 3], ['chris', 'grace', 3],
  ['dana', 'victor', 4], ['dana', 'anita', 3], ['grace', 'ben', 3], ['ben', 'tara', 2], ['naomi', 'ted', 3],
  ['helen', 'paul', 3], ['helen', 'victor', 2], ['paul', 'grace', 2], ['omar', 'wei', 3],
];

/** How two people know each other, shown on each hop of a found route. Strength is 1–5. */
export const ENT_RELATIONSHIPS: Record<string, { how: string; strength: number }> = {
  'john|priya': { how: 'Colleagues at Northgate Security. Priya’s team builds the platform your deals depend on.', strength: 3 },
  'calloway|priya': { how: 'Worked together for four years at Meridian Financial (2018–22). Priya led security engineering on the zero-trust program Richard sponsored.', strength: 4 },
};

export const ENT_PIPELINES: Pipeline[] = [
  { id: 'mycompany', name: 'My Company', kind: 'company', mine: true, hue: [215, 250], tagline: 'Everyone at Northgate Security.', description: 'Your colleagues across engineering, sales, product, and operations.' },
  { id: 'leadership', name: 'Executive Leadership', kind: 'team', mine: true, hue: [265, 300], tagline: 'The leadership team.', description: 'Founders and executives of Northgate Security.' },
  { id: 'gtm', name: 'Sales & GTM', kind: 'team', mine: true, hue: [190, 215], tagline: 'Sales, solutions, and partnerships.', description: 'The go-to-market team and the people who work with it.' },
  { id: 'former', name: 'Former Employers', kind: 'alumni', mine: true, hue: [30, 10], tagline: 'Sentinel Networks and Cobalt Systems.', description: 'People you worked with at earlier companies.' },
  { id: 'college', name: 'University Alumni', kind: 'college', mine: true, hue: [300, 325], tagline: 'Northwestern alumni.', description: 'Classmates and alumni from your university.' },
  { id: 'industry', name: 'Industry Connections', kind: 'club', mine: true, hue: [160, 190], tagline: 'Analysts, investors, and security leaders.', description: 'Peers across the cybersecurity industry.' },
  { id: 'partners', name: 'Strategic Partners', kind: 'company', mine: true, hue: [52, 85], tagline: 'Cloud, channel, and integration partners.', description: 'The partners who take Northgate to market.' },
  { id: 'meridian', name: 'Meridian Financial', kind: 'company', mine: false, hue: [205, 225], tagline: 'Current and former employees.', description: 'People with Meridian Financial experience.' },
  { id: 'harbor', name: 'Harbor Bank', kind: 'company', mine: false, hue: [140, 50], tagline: 'Current and former employees.', description: 'People with Harbor Bank experience.' },
  { id: 'ciso', name: 'CISO Roundtable', kind: 'club', mine: false, hue: [275, 300], tagline: 'Security leaders in financial services.', description: 'Chief information security officers sharing what works.' },
  { id: 'stratus', name: 'Stratus Cloud', kind: 'company', mine: false, hue: [230, 260], tagline: 'Current and former employees.', description: 'People with Stratus Cloud experience.' },
];

export const ENT_SHORT: Record<string, string> = {
  mycompany: 'My Company', leadership: 'Leadership', gtm: 'Sales & GTM', former: 'Former Employers', college: 'University Alumni',
  industry: 'Industry', partners: 'Partners', meridian: 'Meridian Financial', harbor: 'Harbor Bank', ciso: 'CISO Roundtable', stratus: 'Stratus Cloud',
};

export const ENT_POSTS: Post[] = [
  { id: 'h1', pipeline: 'mycompany', author: 'tara', kind: 'ask',
    text: 'Heading into a renewal with a regional bank. Has anyone been through a customer security review and willing to share what to expect?', ago: '1h' },
  { id: 'h2', pipeline: 'gtm', author: 'marcus', kind: 'ask',
    text: 'Looking for a warm introduction to a bank CISO who can pressure-test our new compliance module.', ago: '3h' },
  { id: 'h3', pipeline: 'partners', author: 'dana', kind: 'ask',
    text: 'We are hiring a Partner Manager for the Stratus alliance. A referral from someone in the channel would mean a lot.', ago: '5h' },
  { id: 'm1', pipeline: 'mycompany', author: 'sam', kind: 'update', text: 'Q4 kickoff is Monday. Thank you all for a record quarter.', ago: '6h' },
  { id: 'm2', pipeline: 'mycompany', author: 'raj', kind: 'win', text: 'Zero-trust gateway 3.0 shipped to every customer this week.', ago: '1d' },
  { id: 'l1', pipeline: 'leadership', author: 'linda', kind: 'update', text: 'Board materials are due Friday. Send updates to finance by Wednesday.', ago: '4h' },
  { id: 'l2', pipeline: 'leadership', author: 'sam', kind: 'event', text: 'Leadership offsite, next month in Portland.', ago: '2d' },
  { id: 'g1', pipeline: 'gtm', author: 'chris', kind: 'win', text: 'Closed the largest healthcare contract in company history.', ago: '2h' },
  { id: 'g2', pipeline: 'gtm', author: 'tara', kind: 'update', text: 'New battlecard for financial-services buyers is in the shared drive.', ago: '1d' },
  { id: 'f1', pipeline: 'former', author: 'grace', kind: 'update', text: 'Sentinel alumni dinner in Boston on the 14th. All welcome.', ago: '1d' },
  { id: 'f2', pipeline: 'former', author: 'ben', kind: 'event', text: 'Cobalt Systems reunion, spring. Save the date.', ago: '3d' },
  { id: 'c1', pipeline: 'college', author: 'naomi', kind: 'update', text: 'Northwestern founders breakfast in San Francisco next month.', ago: '5h' },
  { id: 'i1', pipeline: 'industry', author: 'paul', kind: 'update', text: 'Our annual state-of-security report is out. Findings on third-party risk are worth a read.', ago: '1d' },
  { id: 'i2', pipeline: 'industry', author: 'helen', kind: 'event', text: 'CISO Roundtable on financial-services regulation, Thursday.', ago: '2d' },
  { id: 'p1', pipeline: 'partners', author: 'victor', kind: 'update', text: 'Stratus Marketplace listings for security partners open next quarter.', ago: '8h' },
  { id: 'p2', pipeline: 'partners', author: 'anita', kind: 'win', text: 'Orbit certified its first team on Northgate. Welcome aboard.', ago: '2d' },
];

export const ENT_OPPORTUNITIES: Opportunity[] = [
  { id: 'o1', pipeline: 'partners', by: 'victor', type: 'Referral', title: 'Stratus Marketplace listing', org: 'Stratus Cloud', text: 'Happy to walk a security partner through the listing process.' },
  { id: 'o2', pipeline: 'industry', by: 'naomi', type: 'Coffee chat', title: 'Cybersecurity investing coffee', org: 'Brightwave Ventures', text: 'Open to talking with operators about what investors look for.' },
  { id: 'o3', pipeline: 'industry', by: 'helen', type: 'Advice', title: 'What banks look for in a vendor', org: 'Harbor Bank', text: 'Happy to share how security reviews really work.' },
  { id: 'o4', pipeline: 'gtm', by: 'grace', type: 'Referral', title: 'Sales leadership referrals', org: 'Sentinel Networks', text: 'Strong sellers looking for their next team.' },
];

export const ENT_NOTICES: Notice[] = [
  { id: 'n1', kind: 'ask', text: 'Tara asked a question in My Company.', ago: '1h', pipeline: 'mycompany', person: 'tara' },
  { id: 'n2', kind: 'update', text: 'Chris posted a win in Sales & GTM.', ago: '2h', pipeline: 'gtm', person: 'chris' },
  { id: 'n3', kind: 'join', text: 'Helen Okafor joined the CISO Roundtable.', ago: '1d', pipeline: 'ciso', person: 'helen' },
];

export const ENT_HELP_REQUESTS: HelpRequest[] = [
  { id: 'r-tara', postId: 'h1', pipeline: 'mycompany', kind: 'answer', asker: 'tara',
    draft: 'Expect a detailed questionnaire and one call with their security team. Have your pen-test summary and data-flow diagram ready, and bring Wei or Omar for the technical questions.',
    thanks: 'Tara marked your answer helpful.', thankPost: 'Thank you, Morgan Ellis, for walking me through what to expect in a customer security review.' },
  { id: 'r-marcus', postId: 'h2', pipeline: 'gtm', kind: 'intro', asker: 'marcus', connect: 'helen',
    draft: 'Hi Helen, meet Marcus Boyd, our lead solutions engineer. He would value your view on our new compliance module and would only need 20 minutes.',
    thanks: 'Marcus and Helen connected.', thankPost: 'Thank you, Morgan Ellis, for introducing me to Helen Okafor. We are talking next week.' },
  { id: 'r-dana', postId: 'h3', pipeline: 'partners', kind: 'referral', asker: 'dana', org: 'Northgate Security',
    draft: 'I can vouch for strong channel leaders I have worked with. I will share two names with Dana today.',
    thanks: 'The referral was confirmed by Northgate recruiting.', thankPost: 'Thank you, Morgan Ellis, for the referral to the Partner Manager role.' },
];

export const ENT_BASE_KARMA: Record<string, number> = {
  mycompany: 3200, gtm: 2400, industry: 2000, college: 1900, partners: 1700, leadership: 1500, ciso: 1500, stratus: 1300, harbor: 1200, former: 1100, meridian: 900,
};

export const ENT_INTRO_TARGETS: Record<string, number> = {
  priya: 6, chris: 7, tara: 5, dana: 5, raj: 4, victor: 4, grace: 4, naomi: 3, helen: 3, marcus: 3, sam: 3, wei: 2, omar: 2, anita: 2, paul: 1, ben: 1,
};
