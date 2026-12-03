/**
 * Which demo is showing: the University demo (default) or the Enterprise demo.
 *
 * The choice is read ONCE, when the app loads, because the data modules build their fictional worlds
 * at load time. Switching mode fades the screen, remembers the choice, and reloads into the other world.
 * Deep link: ?mode=enterprise or ?mode=university.
 */
export type DemoMode = 'university' | 'enterprise';
const KEY = 'pipeline-demo-mode';

function readMode(): DemoMode {
  try {
    const q = new URLSearchParams(window.location.search).get('mode');
    if (q === 'enterprise' || q === 'university') { window.localStorage.setItem(KEY, q); return q; }
    if (window.localStorage.getItem(KEY) === 'enterprise') return 'enterprise';
  } catch { /* storage can be blocked: fall through to the default */ }
  return 'university';
}

export const MODE: DemoMode = readMode();
export const ENTERPRISE = MODE === 'enterprise';

if (typeof document !== 'undefined') {
  document.documentElement.dataset.mode = MODE;
  document.documentElement.classList.add('mode-in');
  window.setTimeout(() => document.documentElement.classList.remove('mode-in'), 700);
}

/** Fade out, remember the choice, and reload into the other demo from its home screen. */
export function switchMode(next: DemoMode) {
  if (next === MODE) return;
  try { window.localStorage.setItem(KEY, next); } catch { /* ignore */ }
  document.documentElement.classList.add('mode-out');
  window.setTimeout(() => { window.location.href = `/?mode=${next}`; }, 260);
}
