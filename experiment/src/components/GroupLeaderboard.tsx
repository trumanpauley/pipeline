import { useEffect, useMemo, useState } from 'react';
import { GC_COPY, competitionApi, formatValue, type GcBoard, type GcGroupRow, type GcMetric } from '../lib/competition';

const REFRESH_MS = 30_000;

/** What the number next to each group means, in a few words. */
const CAPTION: Record<GcMetric, string> = {
  participation_rate: 'Members taking part',
  completion_rate: 'Finished the experiment',
  participants: 'People taking part',
  completed: 'Finished the experiment',
  referrals: 'Joined through a friend',
};

/**
 * Keeps a leaderboard current: the server's board first (no extra request), then a refresh every
 * 30 seconds and whenever the page comes back into view. A failed refresh keeps what is on screen.
 * token = an invitation link (before joining); null = the signed-in participant.
 */
function useLiveBoard(initial: GcBoard, token: string | null, live: boolean) {
  const [board, setBoard] = useState(initial);
  useEffect(() => setBoard(initial), [initial]);
  useEffect(() => {
    if (!live) return;
    let alive = true;
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const r = await competitionApi.leaderboard(token);
        if (alive && r.visible) setBoard(r.board);
      } catch {
        /* keep the board that is showing */
      }
    };
    const id = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [token, live]);
  return board;
}

const detail = (g: GcGroupRow) =>
  `${g.participants} joined${g.size ? ` · of ${g.size_basis === 'estimated' ? '~' : ''}${g.size}` : ''}`;

/**
 * How groups are doing next to each other. Totals only: no names, no ids, no answers.
 * The bars are drawn relative to the leading group; the figure beside each is the real value.
 *
 *  - compact: the invitation page. Just the standings and one line about what joining adds.
 *  - full:    the completion page. Adds the group detail, the person's own contribution and the
 *             closing line.
 *
 * Never rendered inside the ABC questions.
 */
export function GroupLeaderboard({
  board: initial,
  variant,
  token = null,
  live = true,
  sample = false,
}: {
  board: GcBoard;
  variant: 'compact' | 'full';
  token?: string | null;
  /** false: don't refresh (admin preview). */
  live?: boolean;
  /** Admin preview with made-up numbers: labelled so it can't be mistaken for real participation. */
  sample?: boolean;
}) {
  const board = useLiveBoard(initial, token, live && !sample);
  const copy = {
    headline: board.messaging.headline?.trim() || GC_COPY.headline,
    subline: board.messaging.subline?.trim() || GC_COPY.subline,
    footer: board.messaging.footer?.trim() || GC_COPY.footer,
  };

  // Bars start empty and fill in once, then ease to new values as the data refreshes.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setArmed(true), 60);
    return () => window.clearTimeout(t);
  }, []);

  const widths = useMemo(() => {
    const max = Math.max(0, ...board.groups.map((g) => g.value ?? 0));
    return board.groups.map((g) => (g.value && max > 0 ? Math.max(3, (g.value / max) * 100) : 0));
  }, [board]);

  const mine = board.groups.find((g) => g.is_mine);
  let line: string | null = null;
  if (mine) {
    if (board.me.joined) {
      line = `You’re 1 of ${mine.participants} in ${mine.label}${board.me.referrals ? ` · ${board.me.referrals} joined through you` : ''}`;
    } else {
      line = board.me.adds_pct ? `Joining adds ${board.me.adds_pct}% to ${mine.label}.` : `Joining adds one to ${mine.label}.`;
    }
  }

  return (
    <section
      className={`gc gc-${variant}`}
      aria-label={copy.headline}
      data-testid="group-leaderboard"
      data-variant={variant}
      data-sample={sample ? 'true' : undefined}
    >
      <header className="gc-head">
        <h2 className="gc-title">{copy.headline}</h2>
        {variant === 'full' && <p className="gc-sub">{copy.subline}</p>}
        <p className="gc-caption">
          {CAPTION[board.metric]}
          {sample && <span className="gc-sample">Sample data</span>}
        </p>
      </header>

      <ol className="gc-rows">
        {board.groups.map((g, i) => (
          <li key={`${i}-${g.label}`} className={`gc-row ${g.is_mine ? 'is-mine' : ''}`} aria-current={g.is_mine ? 'true' : undefined}>
            <span className="gc-rank">{g.rank ?? '–'}</span>
            <span className="gc-name">
              {g.label}
              {g.is_mine && <span className="gc-you">You</span>}
            </span>
            <span className="gc-val">{formatValue(board, g)}</span>
            <span className="gc-bar" aria-hidden="true">
              <span className="gc-fill" style={{ width: armed ? `${widths[i]}%` : '0%', transitionDelay: armed ? `${i * 70}ms` : '0ms' }} />
            </span>
            {variant === 'full' && <span className="gc-detail">{detail(g)}</span>}
          </li>
        ))}
      </ol>

      {line && <p className="gc-line" data-testid="gc-contribution">{line}</p>}
      {variant === 'full' && <p className="gc-foot">{copy.footer}</p>}
    </section>
  );
}
