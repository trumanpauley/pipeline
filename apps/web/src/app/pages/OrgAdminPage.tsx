import { useId, useState } from 'react';
import type { OrgAdminOverview, OrgPolicy } from '../../api/types';
import { useApi, useMutation, useQuery } from '../../lib/backend';
import { fmt } from '../../lib/hooks';
import { Link } from '../../lib/router';
import { Avatar, Icon, Spinner, Toggle } from '../../components/ui';
import { useAppData } from '../AppContext';
import { ApiErrorLine, LoadProblem } from '../ErrorNotice';

const PERIOD: Record<OrgPolicy['period'], string> = { month: 'month', quarter: 'quarter', year: 'year' };
const ROLE: Record<string, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };

/**
 * /app/org/:slug: organisation admin. Aggregates only (contract §7): member and request counts, budget
 * and intro outcomes for the period. Never anyone's relationships, comfort, balances or individual intros.
 * One karma policy per organisation (P8), edited here.
 */
export function OrgAdminPage({ slug }: { slug: string }) {
  const api = useApi();
  const orgs = useQuery(() => api.orgListMine(), []);
  const org = orgs.data?.find((o) => o.slug === slug);
  const admin = org && org.my_role !== 'member';
  const overview = useQuery(org && admin ? () => api.orgAdminOverview(org.id) : null, [org?.id, admin]);
  const [page, setPage] = useState(0);
  const members = useQuery(org && admin ? () => api.orgMembers(org.id, 20, page * 20) : null, [org?.id, admin, page]);

  if (orgs.loading && !orgs.data) return <div className="center-fill"><Spinner /></div>;
  if (orgs.error) return <div className="page"><div className="page-inner"><LoadProblem error={orgs.error} onRetry={orgs.reload} what="Your organisations" /></div></div>;
  if (!org || !admin) {
    return <div className="center-fill"><div className="empty"><h1 className="t-h2">Only organisation admins can open this</h1><p>Ask an admin of your organisation if you need access.</p><Link to="/app/you" className="link">Back to You</Link></div></div>;
  }
  const o = overview.data;

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <Link to="/app/you" className="back"><Icon name="back" size={16} /> You</Link>
          <h1 className="t-title comm-title"><Icon name="building" size={22} />{org.name}</h1>
          <p className="muted">{org.kind === 'university' ? 'University' : org.kind === 'enterprise' ? 'Company' : 'Organisation'} · you’re {org.my_role === 'owner' ? 'an owner' : 'an admin'}</p>
        </div>
        <p className="hold-note measure"><Icon name="shield" size={15} />Admins see totals only. Pipeline never shows you anyone’s relationships, how they rated anyone, their karma balance or their individual intros.</p>
        {overview.loading && !o && <Spinner />}
        {overview.error && <LoadProblem error={overview.error} onRetry={overview.reload} what="The overview" />}
        {o && (
          <div className="two-col">
            <div className="section section-gap">
              <Figures o={o} />
              <section className="section" aria-labelledby="org-comm-h">
                <h2 className="t-h2" id="org-comm-h">Communities</h2>
                <table className="table">
                  <thead><tr><th scope="col">Community</th><th scope="col" className="num">Members</th><th scope="col" className="num">Waiting to join</th></tr></thead>
                  <tbody>
                    {o.communities.map((c) => (
                      <tr key={c.id}><td>{c.name}</td><td className="num">{fmt(c.member_count)}</td><td className="num">{c.pending_requests ? <span className="status status-warm">{c.pending_requests}</span> : <span className="faint">0</span>}</td></tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="section" aria-labelledby="org-mem-h">
                <div className="section-head"><h2 className="t-h2" id="org-mem-h">Members</h2><span className="small faint">{fmt(o.member_count)} in total</span></div>
                {members.error && <LoadProblem error={members.error} onRetry={members.reload} what="Members" />}
                <ul className="rows">
                  {(members.data ?? []).map((m) => (
                    <li key={m.id} className="row row-static">
                      <Avatar person={m} size={32} />
                      <span className="row-main"><span className="row-title"><span>{m.display_name}</span></span><span className="row-sub">{m.headline}</span></span>
                      <span className="row-aside">{ROLE[m.role]}</span>
                    </li>
                  ))}
                </ul>
                <div className="pager">
                  <button type="button" className="btn btn-ghost btn-dense" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button>
                  <span className="small faint">Page {page + 1} of {Math.max(1, Math.ceil(o.member_count / 20))}</span>
                  <button type="button" className="btn btn-ghost btn-dense" disabled={(page + 1) * 20 >= o.member_count} onClick={() => setPage((p) => p + 1)}>Next</button>
                </div>
              </section>
            </div>
            <div className="section you-aside aside-after">
              {o.policy && <PolicyEditor key={JSON.stringify(o.policy)} orgId={o.org.id} policy={o.policy} communities={o.communities} />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Aggregates as a plain definition list with hairlines: no stat tiles, no charts for four numbers. */
function Figures({ o }: { o: OrgAdminOverview }) {
  const i = o.intros_this_period;
  const p = o.budget ? PERIOD[o.budget.period as OrgPolicy['period']] ?? o.budget.period : 'period';
  return (
    <section className="section" aria-labelledby="org-fig-h">
      <h2 className="t-h2" id="org-fig-h">This {p}</h2>
      <dl className="figures">
        <div><dt>Members</dt><dd>{fmt(o.member_count)}</dd></div>
        <div><dt>Intros requested</dt><dd>{fmt(i.requested)}</dd></div>
        <div><dt>Completed</dt><dd>{fmt(i.completed)}</dd></div>
        <div><dt>Couldn’t go ahead</dt><dd>{fmt(i.closed)}</dd></div>
        <div><dt>Expired</dt><dd>{fmt(i.expired)}</dd></div>
        {o.budget && <div><dt>Budget left</dt><dd><Icon name="zap" size={14} />{fmt(o.budget.balance)}</dd></div>}
        {o.budget && <div><dt>Spent this {p}</dt><dd>{fmt(o.budget.spent_this_period)}</dd></div>}
      </dl>
    </section>
  );
}

function PolicyEditor({ orgId, policy, communities }: { orgId: string; policy: OrgPolicy; communities: OrgAdminOverview['communities'] }) {
  const api = useApi();
  const { toast } = useAppData();
  const [p, setP] = useState<OrgPolicy>(policy);
  const [cap, setCap] = useState(String(policy.per_member_cap));
  const [max, setMax] = useState(policy.max_price_per_request === null ? '' : String(policy.max_price_per_request));
  const [save, busy, err] = useMutation(api.orgPolicySet);
  const ids = { cap: useId(), period: useId(), max: useId() };
  const capN = Number(cap), maxN = max.trim() === '' ? null : Number(max);
  const valid = Number.isInteger(capN) && capN >= 0 && (maxN === null || (Number.isInteger(maxN) && maxN >= 1));
  const next: OrgPolicy = { ...p, per_member_cap: capN, max_price_per_request: maxN };
  const dirty = JSON.stringify(next) !== JSON.stringify(policy);

  return (
    <section className="aside-block" aria-labelledby="policy-h">
      <h2 className="t-h2" id="policy-h">Karma policy</h2>
      <p className="small muted">How {communities.length ? 'your organisation’s' : 'the'} budget covers members’ intro requests. One policy for the whole organisation.</p>
      <form className="section" onSubmit={async (e) => { e.preventDefault(); if (valid && (await save(orgId, next))) toast('Policy saved. It applies to new requests.'); }}>
        <Toggle checked={p.enabled} label="Cover members’ intro requests" hint={p.enabled ? 'Members can choose the organisation budget when they ask.' : 'Members pay with their own karma.'}
          onChange={(v) => setP({ ...p, enabled: v })} />
        <fieldset className="policy-fields" disabled={!p.enabled}>
          <div className="field">
            <label htmlFor={ids.cap}>Per member, each period</label>
            <input id={ids.cap} className="input" inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d]/g, ''))} aria-describedby={`${ids.cap}-h`} />
            <span className="field-hint" id={`${ids.cap}-h`}>Karma one member can draw from the budget.</span>
          </div>
          <div className="field">
            <label htmlFor={ids.period}>Period</label>
            <select id={ids.period} className="input" value={p.period} onChange={(e) => setP({ ...p, period: e.target.value as OrgPolicy['period'] })}>
              <option value="month">Monthly</option><option value="quarter">Quarterly</option><option value="year">Yearly</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor={ids.max}>Most per request <span className="faint">(optional)</span></label>
            <input id={ids.max} className="input" inputMode="numeric" placeholder="No limit" value={max} onChange={(e) => setMax(e.target.value.replace(/[^\d]/g, ''))} />
          </div>
          <fieldset className="vis-opts">
            <legend>Only for members of</legend>
            <div className="checks">
              {communities.map((c) => (
                <label key={c.id} className="check">
                  <input type="checkbox" checked={p.eligible_community_ids.includes(c.id)}
                    onChange={(e) => setP({ ...p, eligible_community_ids: e.target.checked ? [...p.eligible_community_ids, c.id] : p.eligible_community_ids.filter((x) => x !== c.id) })} />
                  <span>{c.name}</span>
                </label>
              ))}
            </div>
            <span className="field-hint">Leave all unticked to cover every member.</span>
          </fieldset>
        </fieldset>
        <ApiErrorLine error={err} ctx="policy" />
        <button className="btn btn-primary" disabled={busy || !dirty || !valid}>Save policy</button>
      </form>
    </section>
  );
}
