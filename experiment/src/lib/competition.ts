import { rpc } from './api';

/**
 * Group Competition (migration 022): the participant-facing leaderboard and the admin tools around it.
 * Everything here is optional: if the database has no settings for a group, none of these fields exist
 * in any response and the experiment looks exactly as it did before.
 */

export type GcMetric = 'participation_rate' | 'completion_rate' | 'participants' | 'completed' | 'referrals';
export type GcPlacement = 'invite' | 'completion';

export const GC_METRICS: { key: GcMetric; label: string; hint: string }[] = [
  { key: 'participation_rate', label: 'Participation rate', hint: 'Joined ÷ group size. Needs a size for every group; otherwise falls back to completion rate.' },
  { key: 'completion_rate', label: 'Completion rate', hint: 'Finished ÷ joined. Doesn’t depend on group size.' },
  { key: 'participants', label: 'Participants', hint: 'People who joined. Larger groups have an advantage.' },
  { key: 'completed', label: 'Completed', hint: 'People who finished the experiment. Larger groups have an advantage.' },
  { key: 'referrals', label: 'Referrals', hint: 'People who joined through someone’s invitation. Larger groups have an advantage.' },
];

/** One group on the leaderboard: totals only. */
export interface GcGroupRow {
  label: string;
  rank: number | null;
  /** The ranking metric: a fraction (0–1) for rates, a count otherwise. null = nothing to rank yet. */
  value: number | null;
  participants: number;
  completed: number;
  referrals: number;
  size: number | null;
  size_basis: 'estimated' | 'verified' | null;
  rate: number | null;
  is_mine: boolean;
}

export interface GcBoard {
  metric: GcMetric;
  metric_requested: GcMetric;
  unit: 'percent' | 'count';
  fallback: 'size_missing' | null;
  groups: GcGroupRow[];
  me: { joined: boolean; completed?: boolean; referrals?: number; adds_pct: number | null };
  messaging: { headline: string | null; subline: string | null; footer: string | null };
  as_of: string;
}

/** What opening an invitation (placement "invite") or the home state (placement "completion") carries. */
export interface CompetitionPayload {
  placement: GcPlacement;
  condition: 'competition';
  board: GcBoard;
}

export type GcLeaderboardResult = { visible: false } | ({ visible: true } & CompetitionPayload);

/** Default wording. The admin can replace any line; an empty field falls back to these. */
export const GC_COPY = {
  headline: 'How strong is your network?',
  subline: 'Help your Pipeline climb the rankings.',
  footer: 'Every contribution strengthens your network.',
};

// ── Admin ──────────────────────────────────────────────────────────────────────────────────────

export interface GcSettings {
  enabled: boolean;
  ab_enabled: boolean;
  group_label: string | null;
  group_size: number | null;
  size_basis: 'estimated' | 'verified' | null;
  rate_needs_verified: boolean;
  competitor_ids: string[];
  ranking_metric: GcMetric;
  show_on_invite: boolean;
  show_on_completion: boolean;
  headline: string | null;
  subline: string | null;
  footer: string | null;
  updated_at?: string;
}

export const GC_DEFAULT_SETTINGS: GcSettings = {
  enabled: false,
  ab_enabled: false,
  group_label: null,
  group_size: null,
  size_basis: null,
  rate_needs_verified: false,
  competitor_ids: [],
  ranking_metric: 'participation_rate',
  show_on_invite: true,
  show_on_completion: true,
  headline: null,
  subline: null,
  footer: null,
};

export interface GcExperimentRow {
  id: string;
  name: string;
  community_name: string | null;
  is_test: boolean;
  status: 'active' | 'paused';
  abc_enabled: boolean;
  abc_version: 'v1' | 'v2';
  participants: number;
  completed: number;
  referrals: number;
  settings: GcSettings | null;
}

export interface GcPreview {
  board: GcBoard;
  warnings: string[];
  is_test: boolean;
}

export interface GcFilters {
  experimentIds: string[];
  from: string | null;
  to: string | null;
  type: '' | 'abc' | 'abc_v2' | 'none';
  data: 'real' | 'test';
  randomOnly: boolean;
  minAgeHours: number;
}

export const GC_DEFAULT_FILTERS: GcFilters = {
  experimentIds: [],
  from: null,
  to: null,
  type: '',
  data: 'real',
  randomOnly: true,
  minAgeHours: 0,
};

export interface GcConditionStats {
  assignments: number;
  visitors: number;
  repeat_opens: number;
  carried: number;
  joined?: number;
  survey_started?: number;
  survey_completed?: number;
  experiment_completed?: number;
  mean_survey_seconds?: number | null;
  median_survey_seconds?: number | null;
  mean_experiment_seconds?: number | null;
  median_experiment_seconds?: number | null;
  invitations_generated?: number;
  inviters?: number;
  referral_conversions?: number;
  provided_email?: number;
}

export interface GcStats {
  conditions: { control?: GcConditionStats; competition?: GcConditionStats };
  spillover: {
    inviter_condition: 'control' | 'competition' | 'seed' | 'none';
    condition: 'control' | 'competition';
    assigned: number;
    visitors: number;
    joined: number;
    survey_completed: number;
  }[];
  /** Assignment counts by how they were made (before the "randomized only" filter). */
  methods: { random?: number; all?: number };
  data: 'real' | 'test';
  random_only: boolean;
}

const filterArgs = (f: GcFilters) => ({
  p_experiment_ids: f.experimentIds.length ? f.experimentIds : null,
  p_from: f.from ? new Date(f.from).toISOString() : null,
  // The "to" date is inclusive: the end of that day.
  p_to: f.to ? new Date(new Date(f.to).getTime() + 86_400_000).toISOString() : null,
  p_type: f.type || null,
  p_data: f.data,
  p_random_only: f.randomOnly,
  p_min_age_hours: f.minAgeHours,
});

export const competitionApi = {
  /** Refreshes a visible leaderboard. token = an invitation link (before joining); none = the signed-in participant. */
  leaderboard: (token?: string | null) => rpc<GcLeaderboardResult>('get_group_leaderboard', { p_token: token ?? null }),
  adminOverview: () => rpc<{ experiments: GcExperimentRow[] }>('admin_group_competition_overview'),
  adminSave: (experimentId: string, settings: Partial<GcSettings>) =>
    rpc<GcSettings>('admin_save_group_competition', { p_experiment_id: experimentId, p_settings: settings }),
  adminPreview: (experimentId: string) => rpc<GcPreview>('admin_group_leaderboard_preview', { p_experiment_id: experimentId }),
  adminStats: (f: GcFilters) => rpc<GcStats>('admin_group_competition_stats', filterArgs(f)),
  adminExport: (f: GcFilters) => rpc<Record<string, unknown>[]>('admin_group_competition_export', filterArgs(f)),
};

// ── Formatting and statistics ─────────────────────────────────────────────────────────────────

/** "12%" / "7" for a group's ranking value. */
export function formatValue(board: GcBoard, row: GcGroupRow): string {
  if (row.value === null) return '–';
  if (board.unit === 'count') return String(Math.round(row.value));
  const pct = row.value * 100;
  return `${pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%`;
}

export const pct1 = (n: number | null | undefined) => (n === null || n === undefined || Number.isNaN(n) ? '–' : `${(n * 100).toFixed(1)}%`);
export const ratio = (num?: number | null, den?: number | null) => (den ? (num ?? 0) / den : null);

/** Difference in percentage points (competition − control) with a Wald 95% interval. */
export function proportionDiff(c: { x: number; n: number }, t: { x: number; n: number }) {
  if (!c.n || !t.n) return null;
  const p1 = c.x / c.n;
  const p2 = t.x / t.n;
  const diff = p2 - p1;
  const se = Math.sqrt((p1 * (1 - p1)) / c.n + (p2 * (1 - p2)) / t.n);
  return { diff, lo: diff - 1.96 * se, hi: diff + 1.96 * se };
}

/**
 * Made-up numbers for the admin's "sample data" preview ONLY. They are generated here, never
 * stored, never sent to participants, and the preview labels them as sample data.
 */
export function sampleBoard(labels: string[], mine: number, metric: GcMetric): GcBoard {
  const sizes = [60, 40, 80, 50, 70, 45];
  const joined = [14, 11, 9, 7, 6, 4];
  const groups: GcGroupRow[] = labels.map((label, i) => {
    const size = sizes[i % sizes.length];
    const participants = joined[i % joined.length];
    const completed = Math.max(0, participants - 2 - (i % 3));
    const value =
      metric === 'participants' ? participants
        : metric === 'completed' ? completed
          : metric === 'referrals' ? Math.max(0, participants - 6)
            : metric === 'completion_rate' ? completed / participants
              : participants / size;
    return {
      label, rank: 0, value, participants, completed, referrals: Math.max(0, participants - 6),
      size, size_basis: 'estimated', rate: participants / size, is_mine: i === mine,
    };
  });
  const order = [...groups].sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  order.forEach((g, i) => { g.rank = i + 1; });
  return {
    metric,
    metric_requested: metric,
    unit: metric === 'participation_rate' || metric === 'completion_rate' ? 'percent' : 'count',
    fallback: null,
    groups: order,
    me: { joined: false, adds_pct: null },
    messaging: { headline: null, subline: null, footer: null },
    as_of: new Date().toISOString(),
  };
}
