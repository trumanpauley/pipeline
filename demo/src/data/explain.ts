import { INTRO_HISTORY, type Ratings } from './comfort';
import { openTo, overlappingAffiliations } from './context';
import { routesTo, sharedPipelines, type Route } from './graph';
import { JOHN_ID, PEOPLE_BY_ID } from './people';
import { PIPELINES_BY_ID } from './pipelines';

const first = (id: string) => (id === JOHN_ID ? 'you' : PEOPLE_BY_ID[id].name.replace(/^(Dr\.|Prof\.)\s+/, '').split(' ')[0]);
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * Plain-language reasons for the recommended route, built only from facts everyone can see:
 * confirmed connections, shared Pipelines, overlapping affiliations, and introduction history.
 * It never mentions anyone's private ratings, or any number from them.
 */
export function explainRoute(routes: Route[], ratings: Ratings): string[] {
  const best = routes[0];
  if (!best) return [];
  const { path } = best;
  const out: string[] = [];
  const target = path[path.length - 1];

  out.push(path.length === 2 ? `You have a confirmed direct connection with ${first(target)}.`
    : path.length === 3 ? `${first(path[1])} is a confirmed connection of yours who is also connected to ${first(target)}.`
      : 'This is the shortest chain of confirmed connections available.');

  path.slice(1).forEach((id, i) => {
    const a = path[i];
    const shared = sharedPipelines(a, id).map((p) => PIPELINES_BY_ID[p].name).slice(0, 2);
    if (shared.length) out.push(`${a === JOHN_ID ? 'You' : first(a)} and ${first(id)} are both in ${list(shared)}.`);
  });
  const via = path[1];
  if (path.length > 2) {
    const org = overlappingAffiliations(via)[0];
    if (org) out.push(`You and ${first(via)} have both been part of ${org}.`);
    const n = INTRO_HISTORY[via] ?? 0;
    if (n >= 2) out.push(`${first(via)} has made ${n} successful introductions through Pipeline.`);
    if (openTo(PEOPLE_BY_ID[via]).includes('Introductions')) out.push(`${first(via)} has said they are open to making introductions.`);
  }
  if (routes.length > 1) out.push(`Chosen from ${routes.length} available routes.`);

  const hasPrivate = path.slice(1).some((id) => ratings[id]?.kind === 'rated' || ratings[id]?.kind === 'unknown') || Object.keys(ratings).length > 0;
  if (hasPrivate) {
    const base = routesTo(target)[0];
    out.push(base && base.path.join() !== path.join()
      ? 'Your own private responses changed which route comes first.'
      : 'Your own private responses were taken into account.');
  }
  return out;
}
