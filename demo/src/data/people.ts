import type { Experience, Help, Person, PersonKind } from './types';
import { ENTERPRISE } from '../lib/mode';
import { ENT_PEOPLE } from './enterprise';

/**
 * Every person here is FICTIONAL. Names, employers and histories are invented for
 * this demo. Company names are used only to make the scenarios recognisable.
 */

export const JOHN_ID = 'john';

type Row = [
  id: string,
  name: string,
  title: string,
  org: string,
  education: string,
  gradYear: number | null,
  kind: PersonKind,
  experience: Experience[],
  pipelines: string[],
  interests: string[],
  bond: number,
  help: Help,
  location: string,
  hue: number,
];

const x = (org: string, title: string, when: string): Experience => ({ org, title, when });

const rows: Row[] = [
  // ───── John ─────
  ['john', 'John Harvard', 'Undergraduate, Economics', 'Harvard College', 'Harvard College, Economics', 2028, 'undergrad',
    [x('Goldman Sachs', 'Summer Analyst Intern', 'Summer 2026'), x('Harvard Baseball', 'Pitcher', '2024–present')],
    ['baseball', 'dunster', 'college', 'chess', 'es139', 'intern'],
    ['Finance', 'Startups', 'Baseball', 'Chess'], 5, 'high', 'Cambridge, MA', 218],

  // ───── Harvard Baseball ─────
  ['marcus', 'Marcus Webb', 'Undergraduate, Economics', 'Harvard College', 'Harvard College, Economics', 2028, 'undergrad',
    [x('Goldman Sachs', 'Summer Analyst Intern', 'Summer 2026'), x('Harvard Baseball', 'Catcher', '2024–present')],
    ['baseball', 'dunster', 'college', 'intern'], ['Investment banking', 'Baseball'], 5, 'high', 'Cambridge, MA', 12],
  ['danny', 'Danny Okafor', 'Undergraduate, Computer Science', 'Harvard College', 'Harvard College, Computer Science', 2027, 'undergrad',
    [x('Google', 'Software Engineering Intern', 'Summer 2025'), x('Harvard Baseball', 'Infielder', '2023–present')],
    ['baseball', 'dunster', 'college'], ['Software', 'AI', 'Baseball'], 4, 'high', 'Cambridge, MA', 150],
  ['tyler', 'Tyler Brandt', 'Senior, Economics', 'Harvard College', 'Harvard College, Economics', 2026, 'undergrad',
    [x('JPMorgan', 'Summer Analyst', 'Summer 2025'), x('Harvard Baseball', 'Outfielder', '2022–present')],
    ['baseball', 'college'], ['Banking', 'Real estate'], 4, 'high', 'Cambridge, MA', 30],
  ['ryan', 'Ryan Castellano', 'Investment Banking Analyst', 'Goldman Sachs', 'Harvard College, Economics', 2025, 'recent-grad',
    [x('Goldman Sachs', 'Analyst, Investment Banking', '2025–present'), x('Goldman Sachs', 'Summer Analyst', 'Summer 2024'), x('Harvard Baseball', 'Team Captain', '2024–25')],
    ['baseball', 'college', 'goldman', 'hfin'], ['M&A', 'Mentoring'], 4, 'high', 'New York, NY', 8],
  ['jake', 'Jake Lindqvist', 'Analyst', 'RedBird Capital Partners', 'Harvard College, Applied Math', 2024, 'recent-grad',
    [x('RedBird Capital Partners', 'Analyst', '2024–present'), x('Evercore', 'Summer Analyst', 'Summer 2023')],
    ['baseball', 'college', 'redbird', 'hfin'], ['Sports & media investing', 'Private equity'], 3, 'high', 'New York, NY', 205],
  ['chris', 'Chris Park', 'Associate, Investment Banking', 'JPMorgan', 'Harvard College, Government', 2022, 'recent-grad',
    [x('JPMorgan', 'Associate', '2024–present'), x('JPMorgan', 'Analyst', '2022–24')],
    ['baseball', 'college', 'jpm', 'hfin'], ['Healthcare banking', 'Golf'], 2, 'medium', 'New York, NY', 265],
  ['mike', 'Mike Donnelly', 'Vice President, Asset Management', 'Goldman Sachs', 'Harvard College, Economics', 2015, 'alumni',
    [x('Goldman Sachs', 'Vice President', '2021–present'), x('Goldman Sachs', 'Associate', '2017–21')],
    ['baseball', 'college', 'goldman', 'hfin'], ['Asset management', 'Youth baseball'], 2, 'high', 'Boston, MA', 40],
  ['greg', 'Greg Halvorsen', 'Managing Director', 'RedBird Capital Partners', 'Harvard College, Economics', 2008, 'alumni',
    [x('RedBird Capital Partners', 'Managing Director', '2019–present'), x('Goldman Sachs', 'Vice President', '2012–19')],
    ['baseball', 'college', 'redbird', 'hfin'], ['Private equity', 'Sports ownership'], 1, 'low', 'New York, NY', 340],
  ['pat', 'Pat Sullivan', 'Founder & CEO', 'Ledgerline', 'Harvard College, Government', 1995, 'alumni',
    [x('Ledgerline', 'Founder & CEO', '2014–present'), x('Fidelity', 'Director', '2002–14')],
    ['baseball', 'college'], ['Fintech', 'Angel investing'], 1, 'medium', 'Boston, MA', 95],
  ['coach', 'Ben Reyes', 'Assistant Coach', 'Harvard Baseball', 'Dartmouth College', 2013, 'staff',
    [x('Harvard Baseball', 'Assistant Coach', '2019–present')],
    ['baseball'], ['Player development'], 4, 'medium', 'Cambridge, MA', 120],
  ['owen', 'Owen Gallagher', 'First-year', 'Harvard College', 'Harvard College', 2029, 'undergrad',
    [x('Harvard Baseball', 'Pitcher', '2026–present')], ['baseball', 'college'], ['Undecided', 'Baseball'], 3, 'medium', 'Cambridge, MA', 55],

  // ───── Dunster House ─────
  ['priya', 'Priya Raman', 'Undergraduate, Biology & CS', 'Harvard College', 'Harvard College, Computational Biology', 2028, 'undergrad',
    [x('Harvard Innovation Labs', 'Venture Fellow', 'Summer 2026')],
    ['dunster', 'es139', 'college', 'chess'], ['Venture capital', 'Biotech'], 4, 'high', 'Cambridge, MA', 295],
  ['olivia', 'Olivia Chen', 'Undergraduate, Mechanical Engineering', 'Harvard College', 'Harvard College, Engineering', 2027, 'undergrad',
    [x('SpaceX', 'Propulsion Engineering Intern', 'Summer 2026')],
    ['dunster', 'college'], ['Aerospace', 'Rocketry'], 3, 'high', 'Cambridge, MA', 190],
  ['nate', 'Nate Alvarez', 'Senior, Statistics', 'Harvard College', 'Harvard College, Statistics', 2026, 'undergrad',
    [x('McKinsey & Company', 'Incoming Business Analyst', 'Starts 2027'), x('Harvard Chess Club', 'Treasurer', '2024–26')],
    ['dunster', 'chess', 'college'], ['Consulting', 'Chess'], 3, 'high', 'Cambridge, MA', 78],
  ['hannah', 'Hannah Weiss', 'Software Engineer', 'Google', 'Harvard College, Computer Science', 2025, 'recent-grad',
    [x('Google', 'Software Engineer', '2025–present'), x('Google', 'STEP Intern', 'Summer 2023')],
    ['dunster', 'college', 'google'], ['Infrastructure', 'Mentoring'], 3, 'high', 'New York, NY', 170],
  ['sam', 'Sam Oyelaran', 'Product Manager', 'Stripe', 'Harvard College, Economics', 2023, 'recent-grad',
    [x('Stripe', 'Product Manager', '2024–present'), x('Stripe', 'Associate PM', '2023–24')],
    ['dunster', 'college', 'es139'], ['Payments', 'Product'], 2, 'medium', 'San Francisco, CA', 20],
  ['elena', 'Dr. Elena Marsh', 'Faculty Dean', 'Dunster House', 'Harvard PhD, Sociology', null, 'staff',
    [x('Harvard College', 'Faculty Dean, Dunster House', '2021–present')],
    ['dunster', 'college'], ['Mentoring', 'Education'], 3, 'medium', 'Cambridge, MA', 330],
  ['benji', 'Benji Aronson', 'Undergraduate, Government', 'Harvard College', 'Harvard College, Government', 2028, 'undergrad',
    [x('Harvard Undergraduate Council', 'Representative', '2025–present')],
    ['dunster', 'college'], ['Policy', 'Debate'], 5, 'high', 'Cambridge, MA', 105],

  // ───── Harvard Chess Club ─────
  ['alexei', 'Alexei Volkov', 'Undergraduate, Mathematics', 'Harvard College', 'Harvard College, Mathematics', 2028, 'undergrad',
    [x('Jane Street', 'Trading Intern', 'Summer 2026'), x('Harvard Chess Club', 'President', '2025–present')],
    ['chess', 'college'], ['Quant trading', 'Chess'], 4, 'high', 'Cambridge, MA', 245],
  ['ivy', 'Ivy Tran', 'Undergraduate, Computer Science', 'Harvard College', 'Harvard College, Computer Science', 2027, 'undergrad',
    [x('SpaceX', 'Starlink Software Intern', 'Summer 2025')],
    ['chess', 'college'], ['Networking systems', 'Space'], 3, 'high', 'Cambridge, MA', 175],
  ['daniel', 'Daniel Kim', 'Quantitative Trader', 'Jane Street', 'Harvard College, Mathematics', 2024, 'recent-grad',
    [x('Jane Street', 'Quantitative Trader', '2024–present'), x('Harvard Chess Club', 'Co-President', '2023–24')],
    ['chess', 'college', 'hfin'], ['Markets', 'Poker'], 2, 'high', 'New York, NY', 225],
  ['rosa', 'Rosa Delgado', 'Senior Associate', 'Sequoia Capital', 'Harvard College, Economics', 2019, 'alumni',
    [x('Sequoia Capital', 'Senior Associate', '2022–present'), x('Goldman Sachs', 'Analyst', '2019–21')],
    ['chess', 'college', 'hventure', 'hfin'], ['Early-stage venture', 'Chess'], 1, 'medium', 'San Francisco, CA', 320],
  ['victor', 'Victor Hale', 'Engineering Director', 'SpaceX', 'Harvard College, Physics', 2011, 'alumni',
    [x('SpaceX', 'Engineering Director', '2020–present'), x('SpaceX', 'Senior Engineer', '2014–20'), x('Lockheed Martin', 'Engineer', '2011–14')],
    ['chess', 'college', 'spacex'], ['Launch systems', 'Chess'], 1, 'low', 'Hawthorne, CA', 200],

  // ───── ES 139: Innovation & Entrepreneurship ─────
  ['amara', 'Prof. Amara Lindgren', 'Senior Lecturer', 'Harvard College', 'Stanford GSB, MBA', null, 'staff',
    [x('Harvard College', 'Senior Lecturer, ES 139', '2020–present'), x('Tidewell', 'Co-founder & CEO (acquired)', '2012–19')],
    ['es139', 'college', 'hventure'], ['Founders', 'Climate'], 3, 'high', 'Boston, MA', 355],
  ['kevin', 'Kevin Zhao', 'Undergraduate, Computer Science', 'Harvard College', 'Harvard College, Computer Science', 2027, 'undergrad',
    [x('Fieldnote', 'Co-founder', '2025–present')],
    ['es139', 'college', 'chess'], ['Startups', 'Developer tools'], 3, 'medium', 'Cambridge, MA', 140],
  ['sofia', 'Sofia Marino', 'Undergraduate, Economics', 'Harvard College', 'Harvard College, Economics', 2028, 'undergrad',
    [x('Harvard Venture Club', 'Analyst', '2025–present')],
    ['es139', 'college'], ['Venture capital', 'Consumer'], 3, 'high', 'Cambridge, MA', 335],
  ['ethan', 'Ethan Brooks', 'Senior, Economics', 'Harvard College', 'Harvard College, Economics', 2026, 'undergrad',
    [x('Google', 'Associate Product Manager Intern', 'Summer 2025'), x('Brightpath', 'Founder', '2025–present')],
    ['es139', 'college'], ['Education tech', 'Product'], 3, 'high', 'Cambridge, MA', 60],
  ['maya', 'Maya Patel', 'Founder & CEO', 'Orbitrail', 'Harvard College, Physics', 2013, 'alumni',
    [x('Orbitrail', 'Founder & CEO', '2019–present'), x('SpaceX', 'Systems Engineer', '2014–19')],
    ['es139', 'college', 'spacex'], ['Space logistics', 'Hiring'], 1, 'high', 'Los Angeles, CA', 185],
  ['jordan', 'Jordan Whitfield', 'Principal', 'General Catalyst', 'Harvard College, Economics', 2010, 'alumni',
    [x('General Catalyst', 'Principal', '2018–present'), x('Google', 'Product Manager', '2012–17')],
    ['es139', 'college', 'hventure', 'google'], ['Seed investing', 'Marketplaces'], 1, 'medium', 'Cambridge, MA', 315],
  ['lauren', 'Lauren Ito', 'Analyst', 'RedBird Capital Partners', 'Harvard College, Economics', 2025, 'recent-grad',
    [x('RedBird Capital Partners', 'Analyst', '2025–present'), x('ES 139', 'Teaching Fellow', '2024–25')],
    ['es139', 'college', 'redbird', 'hfin'], ['Sports investing', 'Teaching'], 3, 'high', 'New York, NY', 285],

  // ───── Harvard College (broad) ─────
  ['chloe', 'Chloe Barrett', 'Undergraduate, Economics', 'Harvard College', 'Harvard College, Economics', 2027, 'undergrad',
    [x('JPMorgan', 'Asset Management Intern', 'Summer 2026')],
    ['college', 'es139'], ['Asset management', 'Running'], 3, 'high', 'Cambridge, MA', 10],
  ['tomas', 'Tomás Rivera', 'Senior, Applied Math', 'Harvard College', 'Harvard College, Applied Math', 2026, 'undergrad',
    [x('Goldman Sachs', 'Summer Analyst (return offer)', 'Summer 2025')],
    ['college', 'intern'], ['Markets', 'Soccer'], 3, 'high', 'Cambridge, MA', 160],
  ['grace', 'Grace Liu', 'Product Marketing Manager', 'Google', 'Harvard College, Statistics', 2023, 'recent-grad',
    [x('Google', 'Product Marketing Manager', '2024–present'), x('Google', 'Associate Product Marketing Manager', '2023–24')],
    ['college', 'google'], ['Marketing', 'Cloud'], 2, 'high', 'Mountain View, CA', 130],
  ['andre', 'Andre Washington', 'Director', 'JPMorgan', 'Harvard College, Economics', 2018, 'alumni',
    [x('JPMorgan', 'Director, Investment Banking', '2024–present'), x('JPMorgan', 'Vice President', '2021–24')],
    ['college', 'jpm', 'hfin'], ['Leveraged finance', 'Mentoring'], 1, 'medium', 'New York, NY', 250],
  ['natalie', 'Natalie Frost', 'Vice President', 'Goldman Sachs', 'Harvard College, Economics', 2012, 'alumni',
    [x('Goldman Sachs', 'Vice President, Investment Banking', '2019–present'), x('Goldman Sachs', 'Associate', '2014–19')],
    ['college', 'goldman', 'hfin'], ['Technology banking', 'Recruiting'], 1, 'medium', 'New York, NY', 5],
  ['samir', 'Samir Qureshi', 'VP, Engineering', 'Google', 'Harvard College, Computer Science', 2005, 'alumni',
    [x('Google', 'VP, Engineering (Cloud)', '2019–present'), x('Google', 'Director', '2012–19')],
    ['college', 'google'], ['Distributed systems', 'Engineering leadership'], 0, 'low', 'Sunnyvale, CA', 155],
  ['julia', 'Julia Becker', 'Principal', 'RedBird Capital Partners', 'Harvard College, Economics', 2016, 'alumni',
    [x('RedBird Capital Partners', 'Principal', '2022–present'), x('Bain Capital', 'Associate', '2018–22')],
    ['college', 'redbird', 'hfin'], ['Private equity', 'Media'], 0, 'medium', 'New York, NY', 350],

  // ───── Summer Internship (Summer 2026 analyst class) ─────
  ['aisha', 'Aisha Rahman', 'Undergraduate, Finance', 'University of Pennsylvania', 'Wharton, Finance', 2028, 'undergrad',
    [x('Goldman Sachs', 'Summer Analyst Intern', 'Summer 2026')], ['intern'], ['Investment banking', 'Debate'], 3, 'high', 'Philadelphia, PA', 25],
  ['connor', 'Connor Walsh', 'Undergraduate, Economics', 'Georgetown University', 'Georgetown, Economics', 2027, 'undergrad',
    [x('Goldman Sachs', 'Summer Analyst Intern', 'Summer 2026')], ['intern'], ['Markets', 'Rowing'], 2, 'high', 'Washington, DC', 215],
  ['mei', 'Mei Lin', 'Undergraduate, Management Science', 'Stanford University', 'Stanford, MS&E', 2028, 'undergrad',
    [x('Goldman Sachs', 'Summer Analyst Intern', 'Summer 2026')], ['intern'], ['Fintech', 'Venture'], 2, 'high', 'Stanford, CA', 310],
  ['jamal', 'Jamal Pierce', 'Analyst (intern mentor)', 'Goldman Sachs', 'Howard University, Finance', 2024, 'recent-grad',
    [x('Goldman Sachs', 'Analyst, Investment Banking', '2024–present')], ['intern', 'goldman'], ['Mentoring', 'Basketball'], 4, 'high', 'New York, NY', 140],
  ['diane', 'Diane Kowalski', 'Vice President (program sponsor)', 'Goldman Sachs', 'NYU Stern, Finance', 2014, 'professional',
    [x('Goldman Sachs', 'Vice President', '2020–present'), x('Goldman Sachs', 'Associate', '2016–20')], ['intern', 'goldman'], ['Recruiting', 'Leadership'], 2, 'medium', 'New York, NY', 45],
  ['raj', 'Raj Mehta', 'Managing Director', 'Goldman Sachs', 'Columbia Business School, MBA', 2006, 'professional',
    [x('Goldman Sachs', 'Managing Director', '2018–present')], ['intern', 'goldman'], ['Technology banking', 'Mentoring'], 1, 'low', 'New York, NY', 270],

  // ───── Not yet in John's Pipelines (reachable through others) ─────
  ['emily', 'Emily Foster', 'Senior Software Engineer', 'Google', 'Harvard College, Computer Science', 2020, 'alumni',
    [x('Google', 'Senior Software Engineer', '2023–present'), x('Google', 'Software Engineer', '2020–23')], ['college', 'google'], ['Search infrastructure', 'Climbing'], 0, 'medium', 'New York, NY', 165],
  ['leo', 'Leo Bernstein', 'Product Lead, Starlink', 'SpaceX', 'Harvard College, Engineering', 2014, 'alumni',
    [x('SpaceX', 'Product Lead, Starlink', '2021–present'), x('Bain & Company', 'Consultant', '2014–18')], ['college', 'spacex'], ['Satellite internet', 'Product'], 0, 'medium', 'Redmond, WA', 195],
  ['camille', 'Camille Dubois', 'Associate', 'Goldman Sachs', 'Harvard College, Economics', 2021, 'recent-grad',
    [x('Goldman Sachs', 'Associate, Investment Banking', '2024–present')], ['college', 'goldman', 'hfin'], ['Consumer & retail', 'French cinema'], 0, 'high', 'New York, NY', 18],
  ['wes', 'Wes Thornton', 'Partner', 'RedBird Capital Partners', 'Harvard College, Economics', 2009, 'alumni',
    [x('RedBird Capital Partners', 'Partner', '2020–present'), x('Goldman Sachs', 'Vice President', '2013–20')], ['college', 'redbird', 'hfin'], ['Sports & media', 'Private equity'], 0, 'low', 'New York, NY', 345],
  ['tara', 'Tara Singh', 'Staff Software Engineer', 'Google', 'Harvard College, Computer Science', 2019, 'alumni',
    [x('Google', 'Staff Software Engineer', '2024–present')], ['college', 'google'], ['Machine learning', 'Hiking'], 0, 'high', 'Mountain View, CA', 140],
  ['isaac', 'Isaac Goldman', 'Senior Associate', 'JPMorgan', 'Harvard College, Economics', 2017, 'alumni',
    [x('JPMorgan', 'Senior Associate', '2022–present')], ['college', 'jpm'], ['Healthcare', 'Tennis'], 0, 'medium', 'New York, NY', 255],
  ['zoe', 'Zoe Hammond', 'Mission Systems Engineer', 'SpaceX', 'Harvard College, Engineering', 2022, 'recent-grad',
    [x('SpaceX', 'Mission Systems Engineer', '2022–present')], ['college', 'spacex'], ['Crewed flight', 'Sailing'], 0, 'high', 'Hawthorne, CA', 200],
];

const UNI_PEOPLE: Person[] = rows.map(
  ([id, name, title, org, education, gradYear, kind, experience, pipelines, interests, bond, help, location, hue]) => ({
    id, name, title, org, education, gradYear, kind, experience, pipelines, interests, bond, help, location, hue,
  }),
);

export const PEOPLE: Person[] = ENTERPRISE ? ENT_PEOPLE : UNI_PEOPLE;

export const PEOPLE_BY_ID: Record<string, Person> = Object.fromEntries(PEOPLE.map((p) => [p.id, p]));
export const JOHN = PEOPLE_BY_ID[JOHN_ID];

export const HELP_LABEL: Record<Help, string> = {
  high: 'Very willing to help',
  medium: 'Happy to help',
  low: 'Selective',
};

export const BOND_LABEL = ['No direct tie', 'Know of', 'Acquainted', 'Friendly', 'Close', 'Very close'];

export function initials(name: string): string {
  return name
    .replace(/^(Dr\.|Prof\.)\s+/, '')
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('');
}

export function subtitle(p: Person): string {
  return p.kind === 'staff' || p.kind === 'professional' || p.kind === 'alumni' || p.kind === 'recent-grad'
    ? `${p.title}, ${p.org}`
    : p.title;
}
