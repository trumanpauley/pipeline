import { NetworkMap, type MapRoute } from './NetworkMap';

/** Decorative route map for public pages. Fictional first names only; no data. */
const YOU = { id: 'you', display_name: 'You' };
const TARGET = { id: 't', display_name: 'Mira C' };
const ROUTES: MapRoute[] = [
  { id: 'a', people: [{ id: 'p', display_name: 'Priya' }, { id: 'l', display_name: 'Lena' }], hops: [{ from: 'you', to: 'p', reasons: ['Both in Northgate'] }, { from: 'p', to: 'l', reasons: [] }, { from: 'l', to: 't', reasons: ['Both in Fintech Operators'] }] },
  { id: 'b', people: [{ id: 'k', display_name: 'Aiko' }], hops: [{ from: 'you', to: 'k', reasons: [] }, { from: 'k', to: 't', reasons: [] }] },
  { id: 'c', people: [{ id: 'z', display_name: 'Zara' }, { id: 's', display_name: 'Sofia' }], hops: [{ from: 'you', to: 'z', reasons: [] }, { from: 'z', to: 's', reasons: [] }, { from: 's', to: 't', reasons: [] }] },
];
const BG = [{ id: 'b1', display_name: 'A' }, { id: 'b2', display_name: 'B' }, { id: 'b3', display_name: 'C' }, { id: 'b4', display_name: 'D' }];

export function RouteIllustration() {
  return <NetworkMap you={YOU} target={TARGET} routes={ROUTES} background={BG} label="Illustration of three routes to one person" decorative />;
}
