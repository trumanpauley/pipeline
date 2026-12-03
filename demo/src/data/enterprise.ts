import type { Experience, Help, Notice, Opportunity, Person, PersonKind, Pipeline, Post } from './types';
import type { HelpRequest } from './karma';

/**
 * The ENTERPRISE demo world. Every person, company and event here is FICTIONAL, including Northgate Technologies
 * and Meridian Financial. It is the same product as the university demo, applied to a company: the protagonist
 * (id 'john', so every existing screen works unchanged) is Morgan Ellis, Chief Revenue Officer at Northgate
 * Technologies, a financial planning and forecasting software company, who is pursuing a $500,000 a year contract
 * with Meridian Financial and wants to reach its CFO, Richard Calloway.
 *
 * The scripted scenario is deterministic: searching "CFO at Meridian Financial" always finds the same three
 * trusted paths, and the same one is recommended.
 */

/** Karma price of one introduction PER INTERMEDIARY in the enterprise demo. Change this one number to try other prices. */
export const ENTERPRISE_INTRO_PRICE = 100;
/** Karma the company has allocated for its team's networking (illustrative). */
export const COMPANY_ALLOCATION = 25000;
export const COMPANY = { id: 'northgate', name: 'Northgate Technologies', short: 'Northgate' };

/** The scripted search. Tap the first suggestion, or type it. */
export const SCRIPTED_QUERY = 'CFO at Meridian Financial';
export const SCRIPTED_TARGET = 'calloway';

const x = (org: string, title: string, when: string): Experience => ({ org, title, when });
type Row = [id: string, name: string, title: string, org: string, education: string, gradYear: number | null, kind: PersonKind,
  experience: Experience[], pipelines: string[], interests: string[], bond: number, help: Help, location: string, hue: number];

const NT = 'Northgate Technologies';
const rows: Row[] = [
  // ───── Me ─────
  ['john', 'Morgan Ellis', 'Chief Revenue Officer', NT, 'Harvard Business School, MBA', 2015, 'professional',
    [x(NT, 'Chief Revenue Officer', '2021–present'), x('Salesforce', 'Vice President, Enterprise Sales', '2016–21'), x('Workday', 'Sales Director', '2011–14')],
    ['ngtech', 'leadership', 'gtm', 'hbs', 'salesforce', 'fintech', 'partners', 'revleaders'], ['Enterprise software', 'Financial planning', 'Sailing'], 5, 'high', 'Boston, MA', 218],

  // ───── Northgate Technologies ─────
  ['priya', 'Priya Nair', 'Senior Vice President, Strategic Finance', NT, 'University of Chicago Booth, MBA', 2012, 'professional',
    [x(NT, 'Senior Vice President, Strategic Finance', '2022–present'), x('Meridian Financial', 'Director of Financial Planning & Analysis', '2016–22'), x('Deloitte', 'Senior Consultant', '2012–16')],
    ['ngtech', 'leadership', 'fintech', 'meridian'], ['Financial planning', 'Forecasting', 'Climbing'], 4, 'high', 'Boston, MA', 330],
  ['sam', 'Sam Whitaker', 'Chief Executive Officer', NT, 'Stanford University, MBA', 2005, 'professional',
    [x(NT, 'Co-founder & CEO', '2017–present')], ['ngtech', 'leadership', 'revleaders'], ['Enterprise software', 'Fundraising'], 5, 'medium', 'Boston, MA', 40],
  ['linda', 'Linda Park', 'Chief Operating Officer', NT, 'Wharton, MBA', 2007, 'professional',
    [x(NT, 'COO', '2020–present'), x('Anaplan', 'VP Operations', '2013–20')], ['ngtech', 'leadership'], ['Operations', 'Running'], 4, 'medium', 'Boston, MA', 160],
  ['raj', 'Raj Menon', 'Chief Technology Officer', NT, 'Carnegie Mellon, Computer Science', 2006, 'professional',
    [x(NT, 'Co-founder & CTO', '2017–present')], ['ngtech', 'leadership'], ['Forecasting models', 'Cloud'], 5, 'high', 'Boston, MA', 265],
  ['chris', 'Chris Donovan', 'VP of Enterprise Sales', NT, 'Boston College', 2008, 'professional',
    [x(NT, 'VP of Enterprise Sales', '2021–present'), x('Salesforce', 'Regional Sales Director', '2015–21')], ['ngtech', 'gtm', 'salesforce'], ['Enterprise sales', 'Hockey'], 5, 'high', 'Boston, MA', 12],
  ['tara', 'Tara Lindqvist', 'Enterprise Account Executive', NT, 'University of Michigan', 2013, 'professional',
    [x(NT, 'Enterprise Account Executive', '2022–present'), x('Salesforce', 'Account Executive', '2016–22')], ['ngtech', 'gtm', 'salesforce'], ['Financial services', 'Cycling'], 4, 'high', 'New York, NY', 300],
  ['marcus', 'Marcus Boyd', 'Solutions Consultant', NT, 'Purdue University', 2015, 'professional',
    [x(NT, 'Solutions Consultant', '2022–present')], ['ngtech', 'gtm'], ['Planning models', 'Basketball'], 4, 'medium', 'Chicago, IL', 20],
  ['dana', 'Dana Ortiz', 'Head of Partnerships', NT, 'Northwestern University', 2011, 'professional',
    [x(NT, 'Head of Partnerships', '2022–present'), x('Workday', 'Alliances Manager', '2016–22')], ['ngtech', 'gtm', 'partners'], ['Channel strategy', 'Travel'], 4, 'high', 'Austin, TX', 190],
  ['wei', 'Wei Zhang', 'VP of Engineering', NT, 'UC Berkeley, EECS', 2012, 'professional',
    [x(NT, 'VP of Engineering', '2019–present')], ['ngtech'], ['Data platforms', 'Go'], 2, 'medium', 'Seattle, WA', 205],
  ['omar', 'Omar Haddad', 'Director of Customer Success', NT, 'University of Waterloo', 2016, 'professional',
    [x(NT, 'Director of Customer Success', '2021–present')], ['ngtech', 'gtm'], ['Customer success', 'Chess'], 2, 'medium', 'Toronto, ON', 150],

  // ───── Harvard Business School ’15 ─────
  ['david', 'David Chen', 'Managing Director', 'Cedar Point Capital', 'Harvard Business School, MBA', 2013, 'professional',
    [x('Cedar Point Capital', 'Managing Director', '2018–present'), x('Fortis Bank', 'Vice President, Corporate Finance', '2013–18')],
    ['hbs', 'fintech'], ['Financial services', 'Growth equity', 'Tennis'], 3, 'medium', 'Boston, MA', 105],
  ['naomi', 'Naomi Shah', 'Partner', 'Brightwave Ventures', 'Harvard Business School, MBA', 2015, 'professional',
    [x('Brightwave Ventures', 'Partner', '2018–present')], ['hbs', 'fintech'], ['FinTech investing', 'Pottery'], 3, 'high', 'San Francisco, CA', 280],
  ['ted', 'Ted Brandt', 'Managing Director', 'Halcyon Capital', 'Harvard Business School, MBA', 2015, 'professional',
    [x('Halcyon Capital', 'Managing Director', '2016–present')], ['hbs'], ['Growth equity'], 2, 'low', 'New York, NY', 55],

  // ───── Former Salesforce employees ─────
  ['james', 'James Wilson', 'SVP, Strategic Accounts', 'Ledgerline Systems', 'Duke University', 2009, 'professional',
    [x('Ledgerline Systems', 'SVP, Strategic Accounts', '2021–present'), x('Salesforce', 'Vice President, Enterprise Sales', '2014–21')],
    ['salesforce', 'revleaders'], ['Enterprise sales', 'Financial services', 'Skiing'], 3, 'high', 'New York, NY', 85],
  ['grace', 'Grace Holloway', 'Chief Revenue Officer', 'Brightpath Analytics', 'Northwestern University, MBA', 2009, 'professional',
    [x('Brightpath Analytics', 'Chief Revenue Officer', '2019–present'), x('Salesforce', 'Sales Director', '2011–19')], ['salesforce', 'revleaders'], ['Enterprise sales', 'Tennis'], 4, 'high', 'Boston, MA', 140],
  ['ben', 'Ben Archer', 'Regional Vice President', 'Cobalt Cloud', 'Ohio State University', 2007, 'professional',
    [x('Cobalt Cloud', 'Regional Vice President', '2018–present'), x('Salesforce', 'Account Director', '2012–18')], ['salesforce'], ['Channel sales', 'Golf'], 3, 'medium', 'Columbus, OH', 100],

  // ───── Boston FinTech Network / Enterprise Revenue Leaders / partners ─────
  ['sarah', 'Sarah Wright', 'Managing Partner', 'Wright Advisory', 'Columbia Business School, MBA', 2008, 'professional',
    [x('Wright Advisory', 'Managing Partner', '2019–present'), x('Meridian Financial', 'Advisor to the executive leadership team', '2022–present'), x('McKinsey & Company', 'Associate Partner', '2011–19')],
    ['fintech', 'revleaders', 'partners'], ['Financial services strategy', 'Executive advisory', 'Rowing'], 0, 'medium', 'New York, NY', 20],
  ['elena', 'Elena Cruz', 'Founder & CEO', 'Ledgerwise', 'MIT Sloan, MBA', 2014, 'professional',
    [x('Ledgerwise', 'Founder & CEO', '2019–present')], ['fintech'], ['FinTech', 'Payments'], 2, 'high', 'Boston, MA', 175],
  ['paul', 'Paul Reyes', 'Principal Analyst', 'Fortis Research', 'University of Texas, Economics', 2010, 'professional',
    [x('Fortis Research', 'Principal Analyst', '2018–present')], ['fintech', 'revleaders'], ['FinTech market research'], 3, 'medium', 'Austin, TX', 125],
  ['victor', 'Victor Lang', 'Director of Alliances', 'Stratus Cloud', 'Duke University', 2009, 'professional',
    [x('Stratus Cloud', 'Director of Alliances', '2020–present')], ['partners', 'revleaders'], ['Cloud marketplaces', 'Skiing'], 4, 'high', 'Seattle, WA', 235],
  ['anita', 'Anita Rao', 'Channel Chief', 'Orbit Systems Integrators', 'Rice University', 2008, 'professional',
    [x('Orbit Systems Integrators', 'Channel Chief', '2019–present')], ['partners'], ['Partner programs', 'Cooking'], 3, 'medium', 'Houston, TX', 15],

  // ───── Meridian Financial and other finance leaders (not in my Pipelines) ─────
  ['calloway', 'Richard Calloway', 'Chief Financial Officer', 'Meridian Financial', 'Harvard Business School, MBA', 2013, 'professional',
    [x('Meridian Financial', 'Chief Financial Officer', '2018–present'), x('Fortis Bank', 'Vice President, Corporate Finance', '2013–18')],
    ['meridian', 'finexec', 'buyers'], ['Financial services executives', 'Enterprise financial software buyers', 'Forecasting', 'Rowing'], 0, 'low', 'New York, NY', 205],
  ['hannah', 'Hannah Brooks', 'VP of Procurement', 'Meridian Financial', 'NYU Stern, MBA', 2010, 'professional',
    [x('Meridian Financial', 'VP of Procurement', '2020–present')], ['meridian', 'buyers'], ['Enterprise financial software buyers', 'Vendor management'], 0, 'low', 'New York, NY', 30],
  ['greg', 'Greg Sato', 'VP, Financial Planning', 'Meridian Financial', 'Rutgers University', 2009, 'professional',
    [x('Meridian Financial', 'VP, Financial Planning', '2017–present')], ['meridian', 'buyers'], ['Enterprise financial software buyers', 'Photography'], 0, 'low', 'Jersey City, NJ', 175],
  ['helen', 'Helen Okafor', 'Chief Financial Officer', 'Harbor Bank', 'MIT Sloan, MBA', 2007, 'professional',
    [x('Harbor Bank', 'Chief Financial Officer', '2020–present')], ['finexec', 'buyers', 'revleaders'], ['Financial services executives', 'Enterprise financial software buyers', 'Marathon running'], 3, 'medium', 'Charlotte, NC', 350],
];

export const ENT_PEOPLE: Person[] = rows.map(
  ([id, name, title, org, education, gradYear, kind, experience, pipelines, interests, bond, help, location, hue]) => ({
    id, name, title, org, education, gradYear, kind, experience, pipelines, interests, bond, help, location, hue,
  }),
);

export const ENT_TIES: [string, string, number][] = [
  // The three trusted paths to the Meridian CFO.
  ['priya', 'calloway', 5], ['david', 'calloway', 3], ['james', 'sarah', 3], ['sarah', 'calloway', 4],
  // Everyone else.
  ['priya', 'greg', 3], ['hannah', 'greg', 3], ['calloway', 'greg', 4], ['calloway', 'hannah', 3],
  ['priya', 'raj', 4], ['priya', 'sam', 3], ['priya', 'linda', 3], ['priya', 'wei', 3], ['priya', 'chris', 2],
  ['raj', 'sam', 5], ['raj', 'wei', 4], ['sam', 'linda', 4], ['sam', 'chris', 4], ['sam', 'naomi', 3],
  ['chris', 'tara', 5], ['chris', 'marcus', 4], ['tara', 'marcus', 4], ['chris', 'dana', 3], ['chris', 'grace', 3], ['chris', 'james', 3],
  ['dana', 'victor', 4], ['dana', 'anita', 3], ['grace', 'ben', 3], ['grace', 'james', 3], ['ben', 'tara', 2], ['naomi', 'ted', 3], ['naomi', 'david', 3], ['david', 'ted', 3],
  ['helen', 'paul', 3], ['helen', 'victor', 2], ['paul', 'grace', 2], ['omar', 'wei', 3], ['elena', 'david', 3], ['elena', 'paul', 3], ['sarah', 'elena', 3],
];

/** How two people know each other, shown on each hop of a found route. Strength is 1–5. */
export const ENT_RELATIONSHIPS: Record<string, { how: string; strength: number }> = {
  'john|priya': { how: 'Colleagues at Northgate. Priya leads strategic finance and works with you on enterprise pricing and forecasts.', strength: 4 },
  'calloway|priya': { how: 'Priya worked directly under Richard in Meridian’s finance department for five years (2017–22) and still speaks with him regularly.', strength: 5 },
  'david|john': { how: 'Fellow members of the Harvard Business School alumni network. You see each other at class events.', strength: 3 },
  'calloway|david': { how: 'David attended Harvard Business School with Richard. They keep in touch a few times a year.', strength: 3 },
  'james|john': { how: 'Former Salesforce colleagues. You sold alongside each other for two years.', strength: 3 },
  'james|sarah': { how: 'Strategic partners. James and Sarah have collaborated on several financial-services accounts.', strength: 3 },
  'calloway|sarah': { how: 'Sarah currently advises Meridian’s executive leadership team, including Richard.', strength: 4 },
};

/**
 * The three trusted paths to the Meridian CFO. Recommendation is computed (see `scoreEnterpriseRoute` in graph.ts):
 * relationship strength, relevance to the objective, and the number of intermediaries, so the shortest route is not
 * automatically the best.
 */
export const ENT_ROUTES: { path: string[]; relevance: number; history: string[]; note: string }[] = [
  { path: ['john', 'priya', 'calloway'], relevance: 1,
    history: ['Led financial planning at Meridian (2016–22) and reported directly to Richard.'],
    note: 'Strongest relationship and most relevant: Priya worked directly under Richard, she is your Northgate colleague, and it takes only one introduction.' },
  { path: ['john', 'david', 'calloway'], relevance: 0.55,
    history: ['Harvard Business School classmate of Richard. Managing Director at Cedar Point Capital.'],
    note: 'One introduction, but a looser tie: David and Richard are classmates who keep in touch occasionally, with no day-to-day finance work together.' },
  { path: ['john', 'james', 'sarah', 'calloway'], relevance: 0.75,
    history: ['Former Salesforce colleague. SVP at Ledgerline Systems.', 'Advises Meridian’s executive leadership. Managing Partner at Wright Advisory.'],
    note: 'Two introductions, so two people have to say yes. Sarah’s access to Meridian’s leadership is current, but the chain is longer and each tie is looser.' },
];

export const ENT_PIPELINES: Pipeline[] = [
  { id: 'ngtech', name: 'Northgate Technologies', kind: 'company', mine: true, hue: [215, 250], members: 482, tagline: 'Everyone at Northgate Technologies.', description: 'Colleagues across product, engineering, finance, sales, and customer success.' },
  { id: 'leadership', name: 'Northgate Leadership', kind: 'team', mine: true, hue: [265, 300], members: 14, tagline: 'The executive team.', description: 'Founders and executives of Northgate Technologies.' },
  { id: 'gtm', name: 'Revenue & GTM', kind: 'team', mine: true, hue: [190, 215], members: 68, tagline: 'Sales, solutions, and partnerships.', description: 'The go-to-market team and the people who work with it.' },
  { id: 'hbs', name: 'Harvard Business School ’15', kind: 'college', mine: true, hue: [345, 20], members: 216, tagline: 'Classmates and the wider HBS network.', description: 'Alumni of the Class of 2015 and the HBS network around them.' },
  { id: 'salesforce', name: 'Former Salesforce Employees', kind: 'alumni', mine: true, hue: [200, 225], members: 183, tagline: 'People who sold and built at Salesforce.', description: 'Former colleagues now leading revenue teams across enterprise software.' },
  { id: 'fintech', name: 'Boston FinTech Network', kind: 'club', mine: true, hue: [160, 190], members: 324, tagline: 'Founders, investors, and finance leaders.', description: 'Boston’s financial technology community.' },
  { id: 'partners', name: 'Northgate Strategic Partners', kind: 'company', mine: true, hue: [52, 85], members: 39, tagline: 'Cloud, channel, and advisory partners.', description: 'The partners who take Northgate to market.' },
  { id: 'revleaders', name: 'Enterprise Revenue Leaders', kind: 'club', mine: true, hue: [300, 325], members: 127, tagline: 'CROs and revenue heads at enterprise software companies.', description: 'Peers who run revenue at enterprise companies.' },
  { id: 'meridian', name: 'Meridian Financial', kind: 'company', mine: false, hue: [205, 225], members: 41, tagline: 'Current and former employees.', description: 'People with Meridian Financial experience.' },
  { id: 'finexec', name: 'Financial Services Executives', kind: 'club', mine: false, hue: [275, 300], members: 96, tagline: 'Senior leaders at banks and financial institutions.', description: 'CFOs, treasurers, and finance leaders in financial services.' },
  { id: 'buyers', name: 'Enterprise Financial Software Buyers', kind: 'club', mine: false, hue: [30, 10], members: 58, tagline: 'The people who choose planning and forecasting software.', description: 'Finance and procurement leaders who evaluate financial software.' },
];

export const ENT_SHORT: Record<string, string> = {
  ngtech: 'Northgate', leadership: 'Leadership', gtm: 'Revenue & GTM', hbs: 'HBS ’15', salesforce: 'Salesforce Alumni', fintech: 'Boston FinTech',
  partners: 'Strategic Partners', revleaders: 'Revenue Leaders', meridian: 'Meridian Financial', finexec: 'Finance Executives', buyers: 'Software Buyers',
};

export const ENT_POSTS: Post[] = [
  { id: 'h1', pipeline: 'ngtech', author: 'tara', kind: 'ask',
    text: 'Heading into a renewal with a regional bank. Has anyone been through a customer security and procurement review and willing to share what to expect?', ago: '1h' },
  { id: 'h2', pipeline: 'gtm', author: 'marcus', kind: 'ask',
    text: 'Looking for a warm introduction to a bank finance leader who can pressure-test our new scenario-planning module.', ago: '3h' },
  { id: 'h3', pipeline: 'partners', author: 'dana', kind: 'ask',
    text: 'We are hiring a Partner Manager for the Stratus alliance. A referral from someone in the channel would mean a lot.', ago: '5h' },
  { id: 'm1', pipeline: 'ngtech', author: 'sam', kind: 'update', text: 'Q4 kickoff is Monday. Thank you all for a record quarter.', ago: '6h' },
  { id: 'm2', pipeline: 'ngtech', author: 'raj', kind: 'win', text: 'Driver-based forecasting 3.0 shipped to every customer this week.', ago: '1d' },
  { id: 'l1', pipeline: 'leadership', author: 'linda', kind: 'update', text: 'Board materials are due Friday. Send updates by Wednesday.', ago: '4h' },
  { id: 'l2', pipeline: 'leadership', author: 'sam', kind: 'event', text: 'Leadership offsite, next month in Portland.', ago: '2d' },
  { id: 'g1', pipeline: 'gtm', author: 'chris', kind: 'win', text: 'Closed the largest healthcare contract in company history.', ago: '2h' },
  { id: 'g2', pipeline: 'gtm', author: 'tara', kind: 'update', text: 'New battlecard for financial-services buyers is in the shared drive.', ago: '1d' },
  { id: 'b1', pipeline: 'hbs', author: 'naomi', kind: 'event', text: 'HBS Boston alumni dinner on the 12th. Plus-ones welcome.', ago: '5h' },
  { id: 'b2', pipeline: 'hbs', author: 'ted', kind: 'update', text: 'Class of 2015 reunion planning is open. Volunteers wanted.', ago: '2d' },
  { id: 'f1', pipeline: 'salesforce', author: 'grace', kind: 'update', text: 'Salesforce alumni dinner in Boston on the 14th. All welcome.', ago: '1d' },
  { id: 'f2', pipeline: 'salesforce', author: 'james', kind: 'win', text: 'Ledgerline just closed its first top-ten bank. Thankful for the advice from this group.', ago: '3d' },
  { id: 'c1', pipeline: 'fintech', author: 'elena', kind: 'event', text: 'Boston FinTech demo night next Thursday. Come see six new platforms.', ago: '4h' },
  { id: 'c2', pipeline: 'fintech', author: 'paul', kind: 'update', text: 'Our annual FinTech buyer report is out. Planning software is the top 2027 budget line.', ago: '1d' },
  { id: 'p1', pipeline: 'partners', author: 'victor', kind: 'update', text: 'Stratus Marketplace listings for planning partners open next quarter.', ago: '8h' },
  { id: 'p2', pipeline: 'partners', author: 'anita', kind: 'win', text: 'Orbit certified its first team on Northgate. Welcome aboard.', ago: '2d' },
  { id: 'r1', pipeline: 'revleaders', author: 'grace', kind: 'event', text: 'CRO roundtable on enterprise forecasting accuracy, Thursday.', ago: '2d' },
];

export const ENT_OPPORTUNITIES: Opportunity[] = [
  { id: 'o1', pipeline: 'partners', by: 'victor', type: 'Referral', title: 'Stratus Marketplace listing', org: 'Stratus Cloud', text: 'Happy to walk a planning partner through the listing process.' },
  { id: 'o2', pipeline: 'fintech', by: 'naomi', type: 'Coffee chat', title: 'FinTech investing coffee', org: 'Brightwave Ventures', text: 'Open to talking with operators about what investors look for.' },
  { id: 'o3', pipeline: 'revleaders', by: 'grace', type: 'Advice', title: 'Building an enterprise revenue team', org: 'Brightpath Analytics', text: 'Happy to share what worked scaling from $20M to $100M.' },
  { id: 'o4', pipeline: 'salesforce', by: 'james', type: 'Referral', title: 'Sales leadership referrals', org: 'Ledgerline Systems', text: 'Strong sellers looking for their next team.' },
];

export const ENT_NOTICES: Notice[] = [
  { id: 'n1', kind: 'ask', text: 'Tara asked a question in Northgate Technologies.', ago: '1h', pipeline: 'ngtech', person: 'tara' },
  { id: 'n2', kind: 'update', text: 'Chris posted a win in Revenue & GTM.', ago: '2h', pipeline: 'gtm', person: 'chris' },
  { id: 'n3', kind: 'join', text: 'Elena Cruz joined Boston FinTech Network.', ago: '1d', pipeline: 'fintech', person: 'elena' },
];

export const ENT_HELP_REQUESTS: HelpRequest[] = [
  { id: 'r-tara', postId: 'h1', pipeline: 'ngtech', kind: 'answer', asker: 'tara',
    draft: 'Expect a detailed vendor questionnaire and one call with their finance and security teams. Have your SOC 2 report and implementation plan ready, and bring Marcus for the modeling questions.',
    thanks: 'Tara marked your answer helpful.', thankPost: 'Thank you, Morgan Ellis, for walking me through what to expect in a customer procurement review.' },
  { id: 'r-marcus', postId: 'h2', pipeline: 'gtm', kind: 'intro', asker: 'marcus', connect: 'helen',
    draft: 'Hi Helen, meet Marcus Boyd, our lead solutions consultant. He would value your view on our new scenario-planning module and would only need 20 minutes.',
    thanks: 'Marcus and Helen connected.', thankPost: 'Thank you, Morgan Ellis, for introducing me to Helen Okafor. We are talking next week.' },
  { id: 'r-dana', postId: 'h3', pipeline: 'partners', kind: 'referral', asker: 'dana', org: 'Northgate Technologies',
    draft: 'I can vouch for strong channel leaders I have worked with. I will share two names with Dana today.',
    thanks: 'The referral was confirmed by Northgate recruiting.', thankPost: 'Thank you, Morgan Ellis, for the referral to the Partner Manager role.' },
];

export const ENT_BASE_KARMA: Record<string, number> = {
  ngtech: 3200, gtm: 2400, fintech: 2300, hbs: 2100, revleaders: 1900, salesforce: 1800, partners: 1700, leadership: 1500, finexec: 1300, buyers: 1100, meridian: 900,
};

export const ENT_INTRO_TARGETS: Record<string, number> = {
  priya: 6, chris: 7, tara: 5, dana: 5, raj: 4, victor: 4, grace: 4, james: 5, david: 4, sarah: 3, naomi: 3, helen: 3, marcus: 3, sam: 3, elena: 3, wei: 2, omar: 2, anita: 2, paul: 1, ben: 1,
};
