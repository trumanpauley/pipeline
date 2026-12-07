import type { Visibility } from '../api/types';

/**
 * Route consent (contract D4): who may be routed through one of your relationships. The same three
 * levels everywhere (onboarding, "I know them", Privacy and consent), with one plain sentence each.
 */
export const CONSENT_LEVELS: { value: Visibility; label: string; short: string; explain: string }[] = [
  { value: 'private', label: 'Only me', short: 'Only me', explain: 'Only your own searches use this relationship. Nobody else is routed through it.' },
  { value: 'community', label: 'My communities', short: 'Communities', explain: 'People who share a community with you can be routed through it, in communities where you allow routing.' },
  { value: 'network', label: 'Anyone on Pipeline', short: 'Anyone', explain: 'Anyone signed in to Pipeline can be routed through it.' },
];

export const CONSENT_LABEL: Record<Visibility, string> = { private: 'Only me', community: 'My communities', network: 'Anyone on Pipeline' };
export const consentExplain = (v: Visibility) => CONSENT_LEVELS.find((l) => l.value === v)!.explain;

/** What never changes, whatever the level. One line, shown next to every consent control. */
export const CONSENT_ALWAYS = 'Whatever you choose, nobody ever sees how you rated anyone, and you can change it at any time.';

export const DISCOVER_LABEL: Record<Visibility, string> = { private: 'Nobody (hidden)', community: 'People in my communities', network: 'Anyone on Pipeline' };
