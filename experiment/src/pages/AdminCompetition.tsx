import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { GroupLeaderboard } from '../components/GroupLeaderboard';
import { Button, ErrorText, Loading } from '../components/ui';
import {
  GC_COPY,
  GC_DEFAULT_FILTERS,
  GC_DEFAULT_SETTINGS,
  GC_METRICS,
  competitionApi,
  pct1,
  proportionDiff,
  ratio,
  sampleBoard,
  type GcBoard,
  type GcConditionStats,
  type GcExperimentRow,
  type GcFilters,
  type GcMetric,
  type GcPlacement,
  type GcPreview,
  type GcStats,
} from '../lib/competition';
import { downloadText, toCsv } from '../lib/csv';

/** The admin's "Group Competition" section: settings, a preview of what participants see, and the A/B results. */

const Panel = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => (
  <section className="panel">
    <h2>{title}</h2>
    {note && <p className="muted small">{note}</p>}
    {children}
  </section>
);

const FRIENDLY: Record<string, string> = {
  needs_competitors: 'Pick at least one group to compete with before turning the leaderboard on.',
  competitor_test_mismatch: 'Test groups and real groups can’t compete with each other.',
  invalid_metric: 'Choose one of the listed ranking metrics.',
};
function errorText(e: unknown): string {
  // ApiError hides the server's own text behind a generic message and keeps it in `code`.
  const code = (e as { code?: unknown })?.code;
  const raw = typeof code === 'string' ? code : '';
  const m = `${raw} ${(e as Error)?.message ?? String(e)}`.trim();
  for (const k of Object.keys(FRIENDLY)) if (m.includes(k)) return FRIENDLY[k];
  if (/could not find the function|does not exist|schema cache/i.test(m)) {
    return 'Group Competition isn’t installed in this database yet. Run migration 022_group_competition.sql on the development project.';
  }
  return raw && raw !== (e as Error)?.message ? `${(e as Error)?.message} (${raw})` : m;
}

const WARNING_TEXT = (w: string): string => {
  const [kind, who] = w.split(':');
  switch (kind) {
    case 'no_competitors': return 'No competing groups are selected.';
    case 'size_missing_fallback': return 'A group has no size, so the board ranks by completion rate instead of participation rate.';
    case 'size_missing': return `${who}: no group size entered.`;
    case 'size_below_participants': return `${who}: more people have joined than the entered size, so the size is probably too low.`;
    case 'internal_name': return `${who}: no group name or community name set, so the experiment name would be shown.`;
    case 'everyone_sees_leaderboard': return 'Randomization is off: everyone new sees the leaderboard, and those visits stay out of the comparison.';
    default: return w;
  }
};

export function CompetitionTab({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<GcExperimentRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const o = await competitionApi.adminOverview();
      setRows(o.experiments);
      setError(null);
      setVersion((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);

  if (error && !rows) {
    return (
      <Panel title="Group Competition">
        <ErrorText error={error} />
      </Panel>
    );
  }
  if (!rows) return <Loading />;

  const active = rows.find((r) => r.id === previewId) ?? rows.find((r) => r.settings?.enabled) ?? rows[0] ?? null;

  return (
    <>
      <GroupSettings rows={rows} onSaved={load} onPreview={(id) => { setPreviewId(id); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
      {active && <PreviewPanel key={`${active.id}:${version}`} rows={rows} active={active} onPick={setPreviewId} />}
      <AnalyticsPanel rows={rows} />
    </>
  );
}

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────

function GroupSettings({ rows, onSaved, onPreview }: { rows: GcExperimentRow[]; onSaved: () => void; onPreview: (id: string) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // Make the picked groups compete with each other (each one's list = the others picked).
  const linkPicked = async () => {
    setBusy(true);
    setError(null);
    try {
      const ids = [...picked];
      for (const id of ids) await competitionApi.adminSave(id, { competitor_ids: ids.filter((x) => x !== id) });
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Group Competition"
      note="Each experiment is a group. Nothing here shows to participants until you turn a group’s leaderboard on, and your live experiment is not affected by anything you set until then."
    >
      <div className="stack">
        <p className="eyebrow">Quick setup</p>
        <div className="gc-chips" role="group" aria-label="Pick groups to compete with each other">
          {rows.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`chip ${picked.has(r.id) ? 'is-active' : ''}`}
              aria-pressed={picked.has(r.id)}
              onClick={() => toggle(r.id)}
            >
              {r.settings?.group_label || r.community_name || r.name}{r.is_test ? ' · test' : ''}
            </button>
          ))}
        </div>
        <div className="row-actions">
          <Button variant="secondary" busy={busy} disabled={picked.size < 2} onClick={() => void linkPicked()}>
            Let these groups compete with each other
          </Button>
          <span className="muted small">Pick two or more of the same kind (real or test). This only sets who competes; turn each leaderboard on below.</span>
        </div>
        <ErrorText error={error} />
      </div>
      <div className="gc-admin-list">
        {rows.map((r) => (
          <GroupCard key={`${r.id}:${r.settings?.updated_at ?? ''}`} row={r} all={rows} onSaved={onSaved} onPreview={() => onPreview(r.id)} />
        ))}
      </div>
    </Panel>
  );
}

function Check({ checked, onChange, children, sub }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; sub?: string }) {
  return (
    <label className="preview-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {children}
        {sub && <span className="check-sub">{sub}</span>}
      </span>
    </label>
  );
}

function GroupCard({ row, all, onSaved, onPreview }: { row: GcExperimentRow; all: GcExperimentRow[]; onSaved: () => void; onPreview: () => void }) {
  const s = row.settings ?? GC_DEFAULT_SETTINGS;
  const [enabled, setEnabled] = useState(s.enabled);
  const [ab, setAb] = useState(s.ab_enabled);
  const [label, setLabel] = useState(s.group_label ?? '');
  const [size, setSize] = useState(s.group_size ? String(s.group_size) : '');
  const [basis, setBasis] = useState<'estimated' | 'verified'>(s.size_basis ?? 'estimated');
  const [verifiedOnly, setVerifiedOnly] = useState(s.rate_needs_verified);
  const [competitors, setCompetitors] = useState<string[]>(s.competitor_ids);
  const [metric, setMetric] = useState<GcMetric>(s.ranking_metric);
  const [onInvite, setOnInvite] = useState(s.show_on_invite);
  const [onDone, setOnDone] = useState(s.show_on_completion);
  const [headline, setHeadline] = useState(s.headline ?? '');
  const [subline, setSubline] = useState(s.subline ?? '');
  const [footer, setFooter] = useState(s.footer ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const candidates = all.filter((r) => r.id !== row.id && r.is_test === row.is_test);
  const toggleCompetitor = (id: string) => setCompetitors((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const hint = GC_METRICS.find((m) => m.key === metric)?.hint;

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const n = size.trim() ? Number(size) : null;
      if (n !== null && (!Number.isInteger(n) || n < 1)) throw new Error('Group size must be a whole number, 1 or more.');
      await competitionApi.adminSave(row.id, {
        enabled,
        ab_enabled: ab,
        group_label: label.trim() || null,
        group_size: n,
        size_basis: n === null ? null : basis,
        rate_needs_verified: verifiedOnly,
        competitor_ids: competitors,
        ranking_metric: metric,
        show_on_invite: onInvite,
        show_on_completion: onDone,
        headline: headline.trim() || null,
        subline: subline.trim() || null,
        footer: footer.trim() || null,
      });
      setSaved(true);
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`gc-group ${s.enabled ? 'is-on' : ''}`} data-testid="gc-group">
      <div className="gc-group-head">
        <h3>{row.name}{row.is_test ? ' · test' : ''}</h3>
        <span className="muted small">
          {row.participants} joined · {row.completed} completed · {row.referrals} referred ·{' '}
          {row.abc_enabled ? (row.abc_version === 'v2' ? 'ABC v2' : 'ABC') : 'no ABC'}
        </span>
      </div>

      <Check checked={enabled} onChange={setEnabled} sub="Off: participants see no change at all.">
        Show the leaderboard in this experiment
      </Check>
      <Check
        checked={ab}
        onChange={setAb}
        sub={ab
          ? 'Each person is randomly shown the leaderboard (competition) or nothing (control). Their condition is fixed when they first open their link.'
          : 'Off: everyone new sees the leaderboard. Those visits are kept out of the comparison.'}
      >
        Randomized A/B test
      </Check>

      <div className="experiment-form-row">
        <label>Name shown on the leaderboard
          <input className="input" value={label} maxLength={40} placeholder={row.community_name || row.name} onChange={(e) => setLabel(e.target.value)} aria-label="Group name shown" />
        </label>
        <label>Group size <span className="muted">(members)</span>
          <input className="input" inputMode="numeric" value={size} placeholder="Unknown" onChange={(e) => setSize(e.target.value.replace(/[^\d]/g, ''))} aria-label="Group size" />
        </label>
        <label>Size is
          <select className="input" value={basis} disabled={!size.trim()} onChange={(e) => setBasis(e.target.value as 'estimated' | 'verified')} aria-label="Group size basis">
            <option value="estimated">Estimated</option>
            <option value="verified">Verified</option>
          </select>
        </label>
      </div>

      <div className="stack">
        <p className="eyebrow">Competes with</p>
        {candidates.length === 0 ? (
          <p className="muted small">No other {row.is_test ? 'test' : 'real'} groups yet.</p>
        ) : (
          <div className="gc-chips" role="group" aria-label="Groups this one competes with">
            {candidates.map((c) => (
              <button key={c.id} type="button" className={`chip ${competitors.includes(c.id) ? 'is-active' : ''}`} aria-pressed={competitors.includes(c.id)} onClick={() => toggleCompetitor(c.id)}>
                {c.settings?.group_label || c.community_name || c.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <label>Ranking metric
        <select className="input" value={metric} onChange={(e) => setMetric(e.target.value as GcMetric)} aria-label="Ranking metric">
          {GC_METRICS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
        </select>
        <span className="check-sub">{hint}</span>
      </label>
      {metric === 'participation_rate' && (
        <Check checked={verifiedOnly} onChange={setVerifiedOnly} sub="If any competing group’s size is only an estimate, rank by completion rate instead.">
          Use participation rate only when every size is verified
        </Check>
      )}

      <fieldset className="experiment-onboarding">
        <legend>Where it appears</legend>
        <Check checked={onInvite} onChange={setOnInvite} sub="Compact, on the invitation page, to encourage joining.">Invitation page</Check>
        <Check checked={onDone} onChange={setOnDone} sub="Full, on the completion page, to encourage referrals.">Completion page</Check>
        <p className="muted small">It never appears inside the ABC questions.</p>
      </fieldset>

      <fieldset className="experiment-onboarding">
        <legend>Wording <span className="muted">(empty = the default)</span></legend>
        <label>Headline
          <input className="input" value={headline} maxLength={80} placeholder={GC_COPY.headline} onChange={(e) => setHeadline(e.target.value)} aria-label="Headline" />
        </label>
        <label>Line under it <span className="muted">(completion page)</span>
          <input className="input" value={subline} maxLength={120} placeholder={GC_COPY.subline} onChange={(e) => setSubline(e.target.value)} aria-label="Subline" />
        </label>
        <label>Closing line <span className="muted">(completion page)</span>
          <input className="input" value={footer} maxLength={120} placeholder={GC_COPY.footer} onChange={(e) => setFooter(e.target.value)} aria-label="Closing line" />
        </label>
      </fieldset>

      <ErrorText error={error} />
      <div className="row-actions">
        <Button busy={busy} onClick={() => void save()}>Save</Button>
        <button type="button" className="link" onClick={onPreview}>Preview</button>
        {saved && <span className="gc-ok" role="status">Saved</span>}
      </div>
    </div>
  );
}

// ── Preview ──────────────────────────────────────────────────────────────────────────────────────

function PreviewPanel({ rows, active, onPick }: { rows: GcExperimentRow[]; active: GcExperimentRow; onPick: (id: string) => void }) {
  const [source, setSource] = useState<'live' | 'sample'>('live');
  const [placement, setPlacement] = useState<GcPlacement>('invite');
  const [preview, setPreview] = useState<GcPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    competitionApi.adminPreview(active.id)
      .then((p) => { if (alive) { setPreview(p); setError(null); } })
      .catch((e) => { if (alive) setError(errorText(e)); });
    return () => { alive = false; };
  }, [active.id]);

  const board: GcBoard | null = useMemo(() => {
    if (!preview) return null;
    let base = preview.board;
    if (source === 'sample') {
      const names = base.groups.map((g) => g.label);
      const mine = Math.max(0, base.groups.findIndex((g) => g.is_mine));
      base = { ...sampleBoard(names, mine, base.metric), messaging: base.messaging };
    }
    // Completion page: show the line a participant would see (they are counted; no invented referrals).
    return placement === 'completion' ? { ...base, me: { joined: true, referrals: 0, adds_pct: base.me.adds_pct } } : base;
  }, [preview, source, placement]);

  return (
    <Panel
      title="Preview"
      note="What a participant in the competition condition sees. Participants in the control condition see the experiment exactly as it is today."
    >
      <div className="gc-chips" role="group" aria-label="Group to preview">
        {rows.map((r) => (
          <button key={r.id} type="button" className={`chip ${r.id === active.id ? 'is-active' : ''}`} aria-pressed={r.id === active.id} onClick={() => onPick(r.id)}>
            {r.settings?.group_label || r.community_name || r.name}{r.is_test ? ' · test' : ''}
          </button>
        ))}
      </div>
      <div className="gc-chips" role="group" aria-label="Preview options">
        <button type="button" className={`chip ${placement === 'invite' ? 'is-active' : ''}`} onClick={() => setPlacement('invite')}>Invitation page</button>
        <button type="button" className={`chip ${placement === 'completion' ? 'is-active' : ''}`} onClick={() => setPlacement('completion')}>Completion page</button>
        <button type="button" className={`chip ${source === 'live' ? 'is-active' : ''}`} onClick={() => setSource('live')}>Live data</button>
        <button type="button" className={`chip ${source === 'sample' ? 'is-active' : ''}`} onClick={() => setSource('sample')}>Sample data</button>
      </div>

      <ErrorText error={error} />
      {preview && preview.warnings.length > 0 && (
        <ul className="stack" style={{ margin: 0, paddingLeft: 18 }}>
          {preview.warnings.map((w) => <li key={w} className="gc-warn">{WARNING_TEXT(w)}</li>)}
        </ul>
      )}

      {board ? (
        <div className="gc-preview-wrap">
          <div className="gc-phone" data-testid="gc-preview">
            <GroupLeaderboard board={board} variant={placement === 'invite' ? 'compact' : 'full'} live={false} sample={source === 'sample'} />
            <p className="gc-phone-note">
              {source === 'sample'
                ? 'Sample numbers, made up for this preview. Not real participation.'
                : `Live data from ${active.is_test ? 'test' : 'real'} participation.`}
            </p>
          </div>
        </div>
      ) : !error ? <Loading /> : null}
    </Panel>
  );
}

// ── Analytics ────────────────────────────────────────────────────────────────────────────────────

type ResultRowData = { label: string; note?: string } & (
  | { kind: 'rate'; c: { x: number; n: number }; p: { x: number; n: number } }
  | { kind: 'mean'; c: number | null; p: number | null; fmt: (n: number | null) => string; unit?: string; digits?: number }
  | { kind: 'count'; c: number; p: number }
);

const EMPTY: GcConditionStats = { assignments: 0, visitors: 0, repeat_opens: 0, carried: 0 };
const MIN_N = 30;

const fmtSeconds = (s: number | null | undefined) => {
  if (s === null || s === undefined) return '–';
  const n = Math.round(s);
  return n < 90 ? `${n}s` : `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, '0')}s`;
};
const signed = (n: number, digits = 1) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(digits)}`;

function AnalyticsPanel({ rows }: { rows: GcExperimentRow[] }) {
  const [filters, setFilters] = useState<GcFilters>(GC_DEFAULT_FILTERS);
  const [stats, setStats] = useState<GcStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const set = <K extends keyof GcFilters>(k: K, v: GcFilters[K]) => setFilters((f) => ({ ...f, [k]: v }));
  const groups = rows.filter((r) => r.is_test === (filters.data === 'test'));

  const run = useCallback(async (f: GcFilters) => {
    setBusy(true);
    try {
      setStats(await competitionApi.adminStats(f));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { void run(GC_DEFAULT_FILTERS); }, [run]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const data = await competitionApi.adminExport(filters);
      downloadText(`pipeline-group-competition-${filters.data}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(data));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setExporting(false);
    }
  };

  const C = stats?.conditions.control ?? EMPTY;
  const P = stats?.conditions.competition ?? EMPTY;

  const rate = (label: string, cx?: number, cn?: number, px?: number, pn?: number, note?: string): ResultRowData => ({
    label, note, kind: 'rate', c: { x: cx ?? 0, n: cn ?? 0 }, p: { x: px ?? 0, n: pn ?? 0 },
  });
  const per = (a?: number, b?: number) => ratio(a, b);
  const table: ResultRowData[] = [
    { label: 'Visitors (unique)', kind: 'count', c: C.visitors, p: P.visitors, note: 'Repeat visits and second links on one device count once.' },
    rate('Joined', C.joined, C.visitors, P.joined, P.visitors, 'of visitors'),
    rate('Survey completion', C.survey_completed, C.survey_started, P.survey_completed, P.survey_started, 'of those who started the ABC questions'),
    rate('Survey abandonment', (C.survey_started ?? 0) - (C.survey_completed ?? 0), C.survey_started, (P.survey_started ?? 0) - (P.survey_completed ?? 0), P.survey_started, 'started, not finished'),
    rate('Completed the experiment', C.experiment_completed, C.joined, P.experiment_completed, P.joined, 'of those who joined'),
    { label: 'Average survey time', kind: 'mean', c: C.mean_survey_seconds ?? null, p: P.mean_survey_seconds ?? null, fmt: fmtSeconds, unit: 's', digits: 0, note: `median ${fmtSeconds(C.median_survey_seconds)} vs ${fmtSeconds(P.median_survey_seconds)}` },
    { label: 'Average time to complete the experiment', kind: 'mean', c: C.mean_experiment_seconds ?? null, p: P.mean_experiment_seconds ?? null, fmt: fmtSeconds, unit: 's', digits: 0, note: `median ${fmtSeconds(C.median_experiment_seconds)} vs ${fmtSeconds(P.median_experiment_seconds)}` },
    { label: 'Invitations generated per participant', kind: 'mean', c: per(C.invitations_generated, C.joined), p: per(P.invitations_generated, P.joined), fmt: (n) => (n === null ? '–' : n.toFixed(2)), digits: 2 },
    rate('Made at least one invitation', C.inviters, C.joined, P.inviters, P.joined, 'of those who joined'),
    rate('Referral conversion', C.referral_conversions, C.invitations_generated, P.referral_conversions, P.invitations_generated, 'invitations that led to a new participant'),
    { label: 'Successful referrals per participant', kind: 'mean', c: per(C.referral_conversions, C.joined), p: per(P.referral_conversions, P.joined), fmt: (n) => (n === null ? '–' : n.toFixed(2)), digits: 2 },
    rate('Gave an email', C.provided_email, C.joined, P.provided_email, P.joined, 'of those who joined, voluntarily'),
  ];

  const small = Math.min(C.visitors, P.visitors) < MIN_N;
  const none = !stats || (C.assignments === 0 && P.assignments === 0);

  return (
    <Panel
      title="Analytics: control vs competition"
      note="Compares people randomly shown the leaderboard with people who weren’t. Differences are competition minus control."
    >
      <div className="gc-filters">
        <label>Data
          <select className="input" value={filters.data} onChange={(e) => setFilters((f) => ({ ...f, data: e.target.value as 'real' | 'test', experimentIds: [] }))} aria-label="Real or test data">
            <option value="real">Real participation</option>
            <option value="test">Test groups only</option>
          </select>
        </label>
        <label>Experiment type
          <select className="input" value={filters.type} onChange={(e) => set('type', e.target.value as GcFilters['type'])} aria-label="Experiment type">
            <option value="">All</option>
            <option value="abc">ABC</option>
            <option value="abc_v2">ABC v2</option>
            <option value="none">No ABC questions</option>
          </select>
        </label>
        <label>From
          <input className="input" type="date" value={filters.from ?? ''} onChange={(e) => set('from', e.target.value || null)} aria-label="From date" />
        </label>
        <label>To
          <input className="input" type="date" value={filters.to ?? ''} onChange={(e) => set('to', e.target.value || null)} aria-label="To date" />
        </label>
        <label>Assigned at least
          <select className="input" value={filters.minAgeHours} onChange={(e) => set('minAgeHours', Number(e.target.value))} aria-label="Minimum time since assignment">
            <option value={0}>Any time ago</option>
            <option value={24}>1 day ago</option>
            <option value={72}>3 days ago</option>
            <option value={168}>1 week ago</option>
          </select>
        </label>
      </div>
      <div className="gc-chips" role="group" aria-label="Filter by group">
        {groups.map((g) => {
          const on = filters.experimentIds.includes(g.id);
          return (
            <button key={g.id} type="button" className={`chip ${on ? 'is-active' : ''}`} aria-pressed={on}
              onClick={() => set('experimentIds', on ? filters.experimentIds.filter((x) => x !== g.id) : [...filters.experimentIds, g.id])}>
              {g.settings?.group_label || g.community_name || g.name}
            </button>
          );
        })}
        {groups.length === 0 && <span className="muted small">No groups of this kind.</span>}
        {filters.experimentIds.length === 0 && groups.length > 0 && <span className="muted small">All groups</span>}
      </div>
      <Check checked={filters.randomOnly} onChange={(v) => set('randomOnly', v)} sub="Leave this on: visits from times when randomization was off aren’t a fair comparison.">
        Randomized assignments only
      </Check>
      <div className="row-actions">
        <Button busy={busy} onClick={() => void run(filters)}>Update</Button>
        <Button variant="secondary" busy={exporting} onClick={() => void exportCsv()}>Export anonymized CSV</Button>
      </div>
      <ErrorText error={error} />

      {stats && (
        <>
          {stats.methods.all ? (
            <p className="muted small">
              {stats.methods.all} visit{stats.methods.all === 1 ? '' : 's'} from times with randomization off {filters.randomOnly ? 'are left out.' : 'are included.'}
            </p>
          ) : null}
          {none ? (
            <p className="muted small">No assigned visitors match these filters yet.</p>
          ) : (
            <>
              {small && (
                <p className="gc-warn">Fewer than {MIN_N} visitors in a condition: differences this small are mostly noise.</p>
              )}
              <div className="table-wrap">
                <table data-testid="gc-results">
                  <thead>
                    <tr><th>Measure</th><th>Control</th><th>Competition</th><th>Difference</th></tr>
                  </thead>
                  <tbody>
                    {table.map((r) => <ResultRow key={r.label} r={r} />)}
                  </tbody>
                </table>
              </div>
              <h3 className="subhead">Referral chains</h3>
              <p className="muted small">
                Who invited each visitor, by condition. Competition → control cells show possible spillover: control participants whose invitation came from someone who saw the leaderboard.
              </p>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Inviter was</th><th>Visitor’s condition</th><th>Visitors</th><th>Joined</th><th>Finished the survey</th></tr></thead>
                  <tbody>
                    {stats.spillover.map((s) => (
                      <tr key={`${s.inviter_condition}-${s.condition}`}>
                        <td>{{ seed: 'A seed or broadcast link', none: 'Not in this test', control: 'Control', competition: 'Competition' }[s.inviter_condition]}</td>
                        <td>{s.condition === 'control' ? 'Control' : 'Competition'}</td>
                        <td className="gc-num">{s.visitors}</td>
                        <td className="gc-num">{s.joined}</td>
                        <td className="gc-num">{s.survey_completed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </Panel>
  );
}

function ResultRow({ r }: { r: ResultRowData }) {
  let control: ReactNode = null;
  let comp: ReactNode = null;
  let diff: ReactNode = <span className="gc-faint">–</span>;

  if (r.kind === 'count') {
    control = <span className="gc-num">{r.c}</span>;
    comp = <span className="gc-num">{r.p}</span>;
  } else if (r.kind === 'rate') {
    control = <><span className="gc-num">{pct1(ratio(r.c.x, r.c.n))}</span> <span className="gc-faint gc-num">{r.c.x} / {r.c.n}</span></>;
    comp = <><span className="gc-num">{pct1(ratio(r.p.x, r.p.n))}</span> <span className="gc-faint gc-num">{r.p.x} / {r.p.n}</span></>;
    const d = proportionDiff(r.c, r.p);
    if (d) {
      diff = (
        <span className="gc-num">
          {signed(d.diff * 100)} pp{' '}
          <span className="gc-faint">({signed(d.lo * 100)} to {signed(d.hi * 100)})</span>
          {Math.min(r.c.n, r.p.n) < MIN_N && <span className="gc-faint"> · small n</span>}
        </span>
      );
    }
  } else {
    control = <span className="gc-num">{r.fmt(r.c)}</span>;
    comp = <span className="gc-num">{r.fmt(r.p)}</span>;
    if (r.c !== null && r.p !== null) {
      const d = r.p - r.c;
      diff = <span className="gc-num">{r.unit === 's' ? `${d >= 0 ? '+' : '−'}${fmtSeconds(Math.abs(d))}` : signed(d, r.digits ?? 2)}</span>;
    }
  }
  return (
    <tr>
      <td>
        {r.label}
        {r.note && <span className="check-sub">{r.note}</span>}
      </td>
      <td>{control}</td>
      <td>{comp}</td>
      <td>{diff}</td>
    </tr>
  );
}
