import { JOHN, JOHN_ID, PEOPLE_BY_ID } from './people';
import { mutualCount, sharedPipelines, tie } from './graph';
import type { Person } from './types';

/** Interests members have chosen to share about helping others. Opt-in, so some people list none. */
export function openTo(p: Person): string[] {
  return p.help === 'high' ? ['Mentoring', 'Career advice', 'Introductions'] : p.help === 'medium' ? ['Career advice', 'Introductions'] : [];
}

/** Organisations both John and this person have on their record. */
export function overlappingAffiliations(id: string): string[] {
  const p = PEOPLE_BY_ID[id];
  const mine = new Set([...JOHN.experience.map((e) => e.org), JOHN.org]);
  return [...new Set([...p.experience.map((e) => e.org), p.org].filter((o) => mine.has(o) && o !== 'Harvard College'))];
}

export function sharedInterests(id: string): string[] {
  return PEOPLE_BY_ID[id].interests.filter((i) => JOHN.interests.includes(i));
}

/** Factual one-liner: confirmed connection, mutual connections, shared Pipelines. Never a rating. */
export function contextLine(id: string): string {
  const parts: string[] = [];
  if (tie(JOHN_ID, id) > 0) parts.push('Direct connection');
  const m = mutualCount(id);
  if (m) parts.push(`${m} mutual connection${m > 1 ? 's' : ''}`);
  const s = sharedPipelines(JOHN_ID, id).length;
  if (s && parts.length < 2) parts.push(`${s} shared Pipeline${s > 1 ? 's' : ''}`);
  return parts.slice(0, 2).join(' · ');
}
