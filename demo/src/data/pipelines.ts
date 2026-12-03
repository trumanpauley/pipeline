import type { Opportunity, Notice, Pipeline, Post } from './types';
import { PEOPLE } from './people';
import { ENTERPRISE } from '../lib/mode';
import { ENT_NOTICES, ENT_OPPORTUNITIES, ENT_PIPELINES, ENT_POSTS } from './enterprise';

const UNI_PIPELINES: Pipeline[] = [
  // ───── John's Pipelines ─────
  { id: 'baseball', name: 'Harvard Baseball', kind: 'team', mine: true, hue: [355, 12],
    tagline: 'Players, coaches, and alumni of the program.',
    description: 'Current roster, former teammates, and alumni who played for the Crimson.' },
  { id: 'dunster', name: 'Dunster House', kind: 'house', mine: true, hue: [28, 12],
    tagline: 'Your house, past and present.',
    description: 'Residents, tutors, and alumni of Dunster House.' },
  { id: 'college', name: 'Harvard College', kind: 'college', mine: true, hue: [300, 325],
    tagline: 'Everyone who has called the Yard home.',
    description: 'The broader Harvard College community across class years.' },
  { id: 'chess', name: 'Harvard Chess Club', kind: 'club', mine: true, hue: [218, 255],
    tagline: 'Boards, blitz, and the people behind them.',
    description: 'Club members and alumni, from casual players to tournament regulars.' },
  { id: 'es139', name: 'ES 139: Innovation and Entrepreneurship', kind: 'class', mine: true, hue: [160, 190],
    tagline: 'Classmates, teaching staff, and guest founders.',
    description: 'Students, teaching staff, and the founders and investors who visit the class.' },
  { id: 'intern', name: 'Summer Internship', kind: 'internship', mine: true, hue: [52, 85],
    tagline: 'The Summer 2026 analyst class.',
    description: 'Fellow interns, analyst mentors, and the team that ran the summer program.' },

  // ───── Discoverable ─────
  { id: 'goldman', name: 'Goldman Sachs', kind: 'company', mine: false, hue: [205, 225],
    tagline: 'Current and former employees.', description: 'People with Goldman Sachs experience.' },
  { id: 'google', name: 'Google', kind: 'company', mine: false, hue: [140, 50],
    tagline: 'Current and former employees.', description: 'People with Google experience.' },
  { id: 'spacex', name: 'SpaceX', kind: 'company', mine: false, hue: [230, 260],
    tagline: 'Current and former employees.', description: 'People with SpaceX experience.' },
  { id: 'redbird', name: 'RedBird Capital Partners', kind: 'company', mine: false, hue: [0, 345],
    tagline: 'Current and former employees.', description: 'People with RedBird experience.' },
  { id: 'jpm', name: 'JPMorgan', kind: 'company', mine: false, hue: [200, 215],
    tagline: 'Current and former employees.', description: 'People with JPMorgan experience.' },
  { id: 'hfin', name: 'Harvard Finance Network', kind: 'alumni', mine: false, hue: [45, 28],
    tagline: 'Harvard alumni working in finance.', description: 'Alumni across banking, investing, and asset management.' },
  { id: 'hventure', name: 'Harvard Venture Network', kind: 'alumni', mine: false, hue: [275, 300],
    tagline: 'Harvard founders and investors.', description: 'Alumni building and funding companies.' },
];

export const PIPELINES: Pipeline[] = ENTERPRISE ? ENT_PIPELINES : UNI_PIPELINES;

export const PIPELINES_BY_ID = Object.fromEntries(PIPELINES.map((p) => [p.id, p]));

/** The member count shown for a Pipeline. */
export const memberCount = (p: Pipeline): number => p.members ?? membersOf(p.id).length;

export function membersOf(pipelineId: string) {
  return PEOPLE.filter((p) => p.pipelines.includes(pipelineId));
}

/** Simulated activity. Every post below is fictional and marked as such in the UI. */
const UNI_POSTS: Post[] = [
  // ───── Open requests John can help with (karma demo) ─────
  { id: 'h1', pipeline: 'baseball', author: 'owen', kind: 'ask',
    text: 'Thinking about majoring in economics. Which intro courses were actually worth it, and how did you balance them with practice?', ago: '1h' },
  { id: 'h2', pipeline: 'intern', author: 'aisha', kind: 'ask',
    text: 'Heading into the return-offer conversations. Has anyone been through it and willing to share what to expect?', ago: '2h' },
  { id: 'h3', pipeline: 'dunster', author: 'hannah', kind: 'ask',
    text: 'I am curious about moving into aerospace software. Does anyone know someone who has worked at SpaceX?', ago: '3h' },
  { id: 'h4', pipeline: 'es139', author: 'sofia', kind: 'ask',
    text: 'Looking to meet an early-stage investor who has worked with student founders. A warm introduction would mean a lot.', ago: '4h' },
  { id: 'h5', pipeline: 'college', author: 'benji', kind: 'ask',
    text: 'Looking for a referral to the Goldman Sachs Summer 2027 analyst program. Applications open in January.', ago: '5h' },

  { id: 'b1', pipeline: 'baseball', author: 'ryan', kind: 'ask',
    text: 'Our group is looking for a couple of Summer 2027 analyst referrals. If you are interested in banking, message me and I will pass your name along.', ago: '2h', helpers: ['marcus', 'tyler'] },
  { id: 'b2', pipeline: 'baseball', author: 'coach', kind: 'event',
    text: 'Alumni game is set for Saturday at Soldiers Field. Reply here if you are bringing family.', ago: '5h' },
  { id: 'b3', pipeline: 'baseball', author: 'jake', kind: 'update',
    text: 'RedBird is hosting a small sports-investing coffee in NYC in January. Happy to introduce anyone from the roster who is curious.', ago: '1d' },
  { id: 'b4', pipeline: 'baseball', author: 'tyler', kind: 'win',
    text: 'Signed my return offer with JPMorgan. Thanks to everyone who ran mock interviews with me.', ago: '3d' },
  { id: 'b5', pipeline: 'baseball', author: 'greg', kind: 'update',
    text: 'Still enjoying watching the team from the stands. If a player is thinking about private equity, I am glad to talk about how I got started.', ago: '6d' },

  { id: 'd1', pipeline: 'dunster', author: 'hannah', kind: 'ask',
    text: 'Anyone in the house applying for Google SWE roles this winter? I can review resumes on Sunday.', ago: '4h', helpers: ['danny'] },
  { id: 'd2', pipeline: 'dunster', author: 'elena', kind: 'event',
    text: 'Stein Club dinner with alumni returns Thursday. Four recent grads will be at the tables.', ago: '1d' },
  { id: 'd3', pipeline: 'dunster', author: 'olivia', kind: 'update',
    text: 'Back from the propulsion team at SpaceX. Happy to share what the summer was like with anyone curious about aerospace.', ago: '2d' },
  { id: 'd4', pipeline: 'dunster', author: 'sam', kind: 'win',
    text: 'Our payments team shipped a big launch this week. If you want to hear how product work really goes, ask me.', ago: '5d' },

  { id: 'c1', pipeline: 'college', author: 'natalie', kind: 'ask',
    text: 'Goldman is recruiting for 2027 tech-banking analysts. Send me a note and I will point you to the right people.', ago: '3h', helpers: ['ryan', 'jamal'] },
  { id: 'c2', pipeline: 'college', author: 'julia', kind: 'update',
    text: 'RedBird is opening an analyst class for 2027. I am glad to talk about the work with first-years and sophomores.', ago: '1d' },
  { id: 'c3', pipeline: 'college', author: 'emily', kind: 'ask',
    text: 'Looking to hear from Harvard folks who moved from big tech into startups. Coffee on me.', ago: '2d' },

  { id: 'k1', pipeline: 'chess', author: 'alexei', kind: 'event',
    text: 'Blitz night at Dunster Thursday at 8. Alumni on Zoom are welcome too.', ago: '6h' },
  { id: 'k2', pipeline: 'chess', author: 'daniel', kind: 'update',
    text: 'The quant interview season is starting. Probability puzzles and market-making games are a good way to practice.', ago: '1d', helpers: ['alexei'] },
  { id: 'k3', pipeline: 'chess', author: 'rosa', kind: 'ask',
    text: 'Seed-stage team looking for a summer research intern. Ideally someone who likes systems thinking.', ago: '4d' },

  { id: 'e1', pipeline: 'es139', author: 'maya', kind: 'ask',
    text: 'Orbitrail is hiring summer interns for operations and software. Class members get an interview guaranteed.', ago: '1h', helpers: ['kevin', 'sofia'] },
  { id: 'e2', pipeline: 'es139', author: 'amara', kind: 'event',
    text: 'Reminder: pitch practice next Wednesday. Jordan Whitfield joins as a guest judge.', ago: '8h' },
  { id: 'e3', pipeline: 'es139', author: 'kevin', kind: 'ask',
    text: 'Fieldnote is looking for two beta users for a developer tools demo. Takes 20 minutes.', ago: '2d' },
  { id: 'e4', pipeline: 'es139', author: 'ethan', kind: 'win',
    text: 'Brightpath landed its first school district pilot.', ago: '4d' },

  { id: 'i1', pipeline: 'intern', author: 'jamal', kind: 'update',
    text: 'The 2027 recruiting calendar for the analyst program is up. Applications open in early January.', ago: '3h' },
  { id: 'i2', pipeline: 'intern', author: 'diane', kind: 'ask',
    text: 'If anyone from the summer class wants a reference for a different group, let me know and I will write one.', ago: '1d' },
  { id: 'i3', pipeline: 'intern', author: 'aisha', kind: 'update',
    text: 'Reunion dinner in New York in December. Message me if you are in town.', ago: '2d' },
];

const UNI_OPPORTUNITIES: Opportunity[] = [
  { id: 'o1', pipeline: 'baseball', by: 'ryan', type: 'Referral', title: 'Summer 2027 analyst referral', org: 'Goldman Sachs',
    text: 'Ryan can put your name forward to the Investment Banking recruiting team.' },
  { id: 'o2', pipeline: 'baseball', by: 'jake', type: 'Coffee chat', title: 'Sports & media investing coffee', org: 'RedBird Capital Partners',
    text: 'Small group conversation in New York in January.' },
  { id: 'o3', pipeline: 'dunster', by: 'hannah', type: 'Advice', title: 'Google SWE resume review', org: 'Google',
    text: 'Sunday resume sessions for winter applicants.' },
  { id: 'o4', pipeline: 'dunster', by: 'olivia', type: 'Advice', title: 'Working in aerospace', org: 'SpaceX',
    text: 'An honest look at the propulsion internship.' },
  { id: 'o5', pipeline: 'college', by: 'julia', type: 'Internship', title: '2027 analyst class', org: 'RedBird Capital Partners',
    text: 'Open to sophomores and juniors who are curious about private equity.' },
  { id: 'o6', pipeline: 'es139', by: 'maya', type: 'Internship', title: 'Operations & software internship', org: 'Orbitrail',
    text: 'Interview guaranteed for ES 139 students.' },
  { id: 'o7', pipeline: 'chess', by: 'daniel', type: 'Advice', title: 'Quant interview practice', org: 'Jane Street',
    text: 'Mock interviews for members, via Zoom.' },
  { id: 'o8', pipeline: 'intern', by: 'diane', type: 'Referral', title: 'Internal group transfer reference', org: 'Goldman Sachs',
    text: 'Diane will write a reference if you want to explore a different group.' },
];

const UNI_NOTICES: Notice[] = [
  { id: 'n1', kind: 'ask', pipeline: 'es139', person: 'maya', ago: '1h',
    text: 'Maya Patel posted an opportunity in ES 139: Orbitrail summer internships.' },
  { id: 'n2', kind: 'intro', person: 'marcus', ago: '3h',
    text: 'Marcus Webb offered to introduce you to Ryan Castellano.' },
  { id: 'n3', kind: 'join', pipeline: 'baseball', person: 'owen', ago: '1d',
    text: 'Owen Gallagher joined Harvard Baseball.' },
  { id: 'n4', kind: 'update', pipeline: 'intern', person: 'jamal', ago: '3h',
    text: 'Jamal Pierce shared the 2027 recruiting calendar in Summer Internship.' },
];

export const POSTS: Post[] = ENTERPRISE ? ENT_POSTS : UNI_POSTS;
export const OPPORTUNITIES: Opportunity[] = ENTERPRISE ? ENT_OPPORTUNITIES : UNI_OPPORTUNITIES;
export const NOTICES: Notice[] = ENTERPRISE ? ENT_NOTICES : UNI_NOTICES;
