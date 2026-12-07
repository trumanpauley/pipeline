import { useState } from 'react';
import type { Community, JoinRequest, PublicProfile } from '../../api/types';
import { useApi, useMutation, useQuery } from '../../lib/backend';
import { firstName, relDays } from '../../lib/hooks';
import { Link, navigate } from '../../lib/router';
import { Avatar, Icon, KarmaMark, Spinner, Toggle } from '../../components/ui';
import { useAppData } from '../AppContext';
import { hueFor } from '../hues';
import { KnowSheet } from '../KnowSheet';
import { ApiErrorLine, LoadProblem } from '../ErrorNotice';

const POLICY: Record<Community['join_policy'], string> = {
  open: 'Anyone can join', domain: 'Verified email domain', request: 'Join by request', invite: 'Invite only',
};

export function joinLabel(c: Community): string {
  if (c.my_status === 'active') return 'Joined';
  if (c.my_status === 'pending') return 'Requested';
  return c.join_policy === 'request' ? 'Request to join' : 'Join';
}

const moderates = (c: Community) => c.my_status === 'active' && (c.my_role === 'moderator' || c.my_role === 'owner');

/** /app/c: your communities and ones you can join (public, or your organisation's). */
export function CommunitiesIndex() {
  const api = useApi();
  const { toast } = useAppData();
  const all = useQuery(() => api.communityDiscover(null), []);
  const [join, busy, error] = useMutation(api.communityJoin);
  const list = all.data ?? [];
  const mine = list.filter((c) => c.my_status);
  const other = list.filter((c) => !c.my_status);
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <h1 className="t-title">Communities</h1>
          <p className="muted measure">The groups you belong to are the roads routes travel on. Members of a community can find each other and ask for intros.</p>
        </div>
        {all.loading && !all.data && <Spinner />}
        {all.error && <LoadProblem error={all.error} onRetry={all.reload} what="Communities" />}
        <ApiErrorLine error={error} ctx="join" />
        {all.data && (
          <div className="two-col">
            <section className="section" aria-labelledby="mine-h">
              <h2 className="t-h2" id="mine-h">Yours</h2>
              {mine.length === 0 && <p className="small faint">You haven’t joined a community yet. Pick one you’re really part of.</p>}
              <ul className="rows">{mine.map((c) => <li key={c.id}><CommunityRow c={c} /></li>)}</ul>
            </section>
            <section className="section" aria-labelledby="more-h">
              <h2 className="t-h2" id="more-h">You can join</h2>
              {other.length === 0 && <p className="small faint">Nothing else to join right now. Your organisation’s communities appear here once your email is verified.</p>}
              <ul className="rows">
                {other.map((c) => (
                  <li key={c.id}>
                    <div className="row row-static">
                      <span className="hue hue-lg" style={{ ['--hue' as string]: hueFor(c.slug) }} aria-hidden="true" />
                      <span className="row-main"><span className="row-title"><span>{c.name}</span></span><span className="row-sub">{c.member_count} members · {POLICY[c.join_policy]}</span></span>
                      <button type="button" className="btn btn-secondary btn-dense" disabled={busy} aria-label={`${joinLabel(c)}: ${c.name}`}
                        onClick={async () => { const r = await join(c.id); if (r) toast(r.value.my_status === 'pending' ? `Request sent to ${c.name}. A moderator will review it.` : `You joined ${c.name}.`); }}>{joinLabel(c)}</button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function CommunityRow({ c }: { c: Community }) {
  const api = useApi();
  const reqs = useQuery(moderates(c) ? () => api.communityJoinRequests(c.id) : null, [c.id, moderates(c)]);
  const n = reqs.data?.length ?? 0;
  return (
    <Link to={`/app/c/${c.slug}`} className="row">
      <span className="hue hue-lg" style={{ ['--hue' as string]: hueFor(c.slug) }} aria-hidden="true" />
      <span className="row-main"><span className="row-title"><span>{c.name}</span></span><span className="row-sub">{c.member_count} members{c.my_role && c.my_role !== 'member' ? ` · ${c.my_role === 'owner' ? 'Owner' : 'Moderator'}` : ''}</span></span>
      <span className="row-aside">{c.my_status === 'pending' ? <span className="status status-warm">Requested</span> : n ? <span className="status status-warm">{n} to review</span> : ''}</span>
    </Link>
  );
}

/** /app/c/:slug: members (no feed), join requests for moderators, your routing preference here, and leave. */
export function CommunityPage({ slug }: { slug: string }) {
  const api = useApi();
  const { toast, me, relationships } = useAppData();
  const all = useQuery(() => api.communityDiscover(null), []);
  const mine = useQuery(() => api.communityListMine(), []);
  const c = (mine.data ?? []).find((x) => x.slug === slug) ?? (all.data ?? []).find((x) => x.slug === slug);
  const member = c?.my_status === 'active';
  const members = useQuery(c && member ? () => api.communityMembers(c.id, 100, 0) : null, [c?.id, member]);
  const [join, jBusy, jErr] = useMutation(api.communityJoin);
  const [leave, lBusy, lErr] = useMutation(api.communityLeave);
  const [setRoutable, , rErr] = useMutation(api.communitySetRoutable);
  const [routable, setLocalRoutable] = useState<boolean | null>(null);
  const [filter, setFilter] = useState('');
  const [knowing, setKnowing] = useState<PublicProfile | null>(null);
  const [leaving, setLeaving] = useState(false);

  if (!c) return <div className="center-fill">{all.loading || mine.loading ? <Spinner /> : <div className="empty"><p>That community isn’t visible to you.</p><Link to="/app/c" className="link">All communities</Link></div>}</div>;
  const known = new Set(relationships.map((r) => r.person.id));
  const shown = (members.data ?? []).filter((p) => p.id !== me.id).filter((p) => !filter || `${p.display_name} ${p.headline ?? ''}`.toLowerCase().includes(filter.toLowerCase()));
  const isRoutable = routable ?? c.my_routable ?? true;

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head-row">
          <div className="page-head">
            <Link to="/app/c" className="back"><Icon name="back" size={16} /> Communities</Link>
            <h1 className="t-title comm-title"><span className="hue" style={{ ['--hue' as string]: hueFor(c.slug) }} aria-hidden="true" />{c.name}</h1>
            <p className="muted">{c.member_count} members · {POLICY[c.join_policy]}{c.my_role && c.my_role !== 'member' && c.my_status === 'active' ? ` · You’re ${c.my_role === 'owner' ? 'an owner' : 'a moderator'}` : ''}</p>
          </div>
          {!c.my_status && <button type="button" className="btn btn-primary btn-dense" disabled={jBusy} onClick={async () => { const r = await join(c.id); if (r) toast(r.value.my_status === 'pending' ? 'Request sent. A moderator will review it.' : `Welcome to ${c.name}.`); }}>{joinLabel(c)}</button>}
          {c.my_status === 'pending' && <span className="status status-warm">Request pending</span>}
        </div>
        <ApiErrorLine error={jErr ?? lErr ?? rErr} ctx="join" />
        {c.my_status === 'pending' && <p className="hold-note measure"><Icon name="clock" size={15} />A moderator will review your request. You’ll get a notification when you’re in. If it isn’t approved, nothing is sent and nobody else is told.</p>}
        <div className="two-col">
          <section className="section" aria-labelledby="members-h">
            {moderates(c) && <JoinQueue community={c} />}
            <div className="section-head"><h2 className="t-h2" id="members-h">Members</h2><span className="small faint">{member && members.data ? `${shown.length} shown` : ''}</span></div>
            {member ? (
              <>
                <div className="field">
                  <label className="sr-only" htmlFor="member-filter">Filter members</label>
                  <input id="member-filter" className="input" type="search" placeholder={`Filter ${c.name} members`} value={filter} onChange={(e) => setFilter(e.target.value)} />
                </div>
                {members.loading && !members.data && <Spinner />}
                {members.error && <LoadProblem error={members.error} onRetry={members.reload} what="Members" />}
                {members.data && shown.length === 0 && <p className="small faint">{filter ? `No members match “${filter}”.` : 'No other members are visible to you yet.'}</p>}
                <ul className="rows">
                  {shown.map((p) => (
                    <li key={p.id} className="member-row">
                      <Link to={`/app/p/${p.handle}`} className="row" data-result="true">
                        <Avatar person={p} size={36} />
                        <span className="row-main">
                          <span className="row-title"><span>{p.display_name}</span><KarmaMark value={p.lifetime_karma} /></span>
                          <span className="row-sub">{p.headline ?? `${firstName(p.display_name)} on Pipeline`}</span>
                        </span>
                      </Link>
                      {known.has(p.id)
                        ? <span className="small faint member-known"><Icon name="check" size={14} /> You know {firstName(p.display_name)}</span>
                        : <button type="button" className="btn btn-ghost btn-dense" onClick={() => setKnowing(p)} aria-label={`I know ${p.display_name}`}><Icon name="userplus" size={16} /> I know them</button>}
                    </li>
                  ))}
                </ul>
              </>
            ) : <p className="muted">Members are visible once you’ve joined.</p>}
          </section>
          <aside className="section">
            <div className="aside-block">
              <h2 className="t-h2">Ways to help</h2>
              <p className="small muted">Requests where someone here could use your intro show up in <Link to="/app/intros" className="link">Intros</Link>. There is no feed.</p>
            </div>
            {member && (
              <div className="aside-block">
                <h2 className="t-h2">Your settings here</h2>
                <Toggle checked={isRoutable} label="People here can route intros through me"
                  hint="Turn off to stop appearing as a go-between for members of this community. You can still ask for intros."
                  onChange={async (v) => { setLocalRoutable(v); if (await setRoutable(c.id, v)) toast(v ? 'You can be part of routes here.' : 'You won’t be suggested as a go-between here.'); else setLocalRoutable(!v); }} />
                {leaving ? (
                  <div className="confirm-inline" role="group" aria-label="Confirm leaving">
                    <p className="small">Leave {c.name}? Routes through this community stop working for you.</p>
                    <div className="actions">
                      <button type="button" className="btn btn-danger btn-dense" disabled={lBusy} onClick={async () => { if (await leave(c.id)) { toast(`You left ${c.name}.`); navigate('/app/c'); } }}>Leave</button>
                      <button type="button" className="btn btn-ghost btn-dense" onClick={() => setLeaving(false)}>Stay</button>
                    </div>
                  </div>
                ) : <div><button type="button" className="btn btn-danger btn-dense" onClick={() => setLeaving(true)}>Leave community</button></div>}
              </div>
            )}
          </aside>
        </div>
      </div>
      {knowing && <KnowSheet person={knowing} onClose={() => setKnowing(null)} />}
    </div>
  );
}

/** Moderators: approve, or decline quietly (the person is not told). Contract §7. */
function JoinQueue({ community: c }: { community: Community }) {
  const api = useApi();
  const reqs = useQuery(() => api.communityJoinRequests(c.id), [c.id]);
  const list = reqs.data ?? [];
  return (
    <section className="section mod-queue" aria-labelledby="queue-h">
      <div className="section-head"><h2 className="t-h2" id="queue-h">Asking to join</h2><span className="small faint">{reqs.data ? `${list.length} waiting` : ''}</span></div>
      {reqs.loading && !reqs.data && <Spinner />}
      {reqs.error && <LoadProblem error={reqs.error} onRetry={reqs.reload} what="Join requests" />}
      {reqs.data && list.length === 0 && <p className="small faint">No one is waiting. New requests appear here and in your notifications.</p>}
      <ul className="rows">{list.map((r) => <JoinRow key={r.user.id} c={c} r={r} />)}</ul>
      {list.length > 0 && <p className="small faint"><Icon name="eyeoff" size={12} /> Declining is quiet: nobody is told, and the request simply goes away.</p>}
    </section>
  );
}

function JoinRow({ c, r }: { c: Community; r: JoinRequest }) {
  const api = useApi();
  const { toast } = useAppData();
  const [decide, busy, err] = useMutation(api.communityJoinDecide);
  const first = firstName(r.user.display_name);
  return (
    <li className="mod-row">
      <Avatar person={r.user} size={36} />
      <span className="row-main">
        <span className="row-title"><span>{r.user.display_name}</span></span>
        <span className="row-sub">{r.user.headline ? `${r.user.headline} · ` : ''}asked {relDays(r.requested_at)}</span>
      </span>
      <span className="mod-actions">
        <button type="button" className="btn btn-accent btn-dense" disabled={busy} aria-label={`Approve ${r.user.display_name}`} onClick={async () => { if (await decide(c.id, r.user.id, true)) toast(`${first} is in. They’ve been told.`); }}>Approve</button>
        <button type="button" className="btn btn-ghost btn-dense" disabled={busy} aria-label={`Decline ${r.user.display_name} quietly`} onClick={async () => { if (await decide(c.id, r.user.id, false)) toast(`Declined quietly. ${first} isn’t told.`); }}>Decline</button>
      </span>
      <ApiErrorLine error={err} ctx="moderation" />
    </li>
  );
}
