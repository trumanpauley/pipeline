import { useState } from 'react';
import type { Community } from '../../api/types';
import { errorText, useApi, useMutation, useQuery } from '../../lib/backend';
import { Link, navigate } from '../../lib/router';
import { ErrorLine, Spinner, Toggle } from '../../components/ui';
import { useAppData } from '../AppContext';
import { hueFor } from '../hues';
import { PersonRow } from './SearchPage';

const POLICY: Record<Community['join_policy'], string> = {
  open: 'Anyone can join', domain: 'Verified email domain', request: 'Join by request', invite: 'Invite only',
};

export function joinLabel(c: Community): string {
  if (c.my_status === 'active') return 'Joined';
  if (c.my_status === 'pending') return 'Requested';
  return c.join_policy === 'request' ? 'Request to join' : 'Join';
}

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
        <ErrorLine text={errorText(error)} />
        <div className="two-col">
          <section className="section" aria-labelledby="mine-h">
            <h2 className="t-h2" id="mine-h">Yours</h2>
            <ul className="rows">{mine.map((c) => <li key={c.id}><CommunityRow c={c} /></li>)}</ul>
          </section>
          <section className="section" aria-labelledby="more-h">
            <h2 className="t-h2" id="more-h">You can join</h2>
            {other.length === 0 && <p className="small faint">Nothing else to join right now.</p>}
            <ul className="rows">
              {other.map((c) => (
                <li key={c.id}>
                  <div className="row" style={{ cursor: 'default' }}>
                    <span className="hue" style={{ ['--hue' as string]: hueFor(c.slug), width: 10, height: 10 }} aria-hidden="true" />
                    <span className="row-main"><span className="row-title"><span>{c.name}</span></span><span className="row-sub">{c.member_count} members · {POLICY[c.join_policy]}</span></span>
                    <button type="button" className="btn btn-secondary btn-dense" disabled={busy} onClick={async () => { const r = await join(c.id); if (r) toast(r.value.my_status === 'pending' ? `Request sent to ${c.name}.` : `You joined ${c.name}.`); }}>{joinLabel(c)}</button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

function CommunityRow({ c }: { c: Community }) {
  return (
    <Link to={`/app/c/${c.slug}`} className="row">
      <span className="hue" style={{ ['--hue' as string]: hueFor(c.slug), width: 10, height: 10 }} aria-hidden="true" />
      <span className="row-main"><span className="row-title"><span>{c.name}</span></span><span className="row-sub">{c.member_count} members{c.my_role && c.my_role !== 'member' ? ` · ${c.my_role}` : ''}</span></span>
      <span className="row-aside">{c.my_status === 'pending' ? 'Requested' : ''}</span>
    </Link>
  );
}

/** /app/c/:slug: members (no feed), your routing preference here, and leave. */
export function CommunityPage({ slug }: { slug: string }) {
  const api = useApi();
  const { toast, me } = useAppData();
  const all = useQuery(() => api.communityDiscover(null), []);
  const mine = useQuery(() => api.communityListMine(), []);
  const c = (mine.data ?? []).find((x) => x.slug === slug) ?? (all.data ?? []).find((x) => x.slug === slug);
  const member = c?.my_status === 'active';
  const members = useQuery(c && member ? () => api.communityMembers(c.id, 100, 0) : null, [c?.id, member]);
  const [join, jBusy, jErr] = useMutation(api.communityJoin);
  const [leave, lBusy, lErr] = useMutation(api.communityLeave);
  const [setRoutable, rBusy, rErr] = useMutation(api.communitySetRoutable);
  const [routable, setLocalRoutable] = useState(true);
  const [filter, setFilter] = useState('');

  if (!c) return <div className="center-fill">{all.loading || mine.loading ? <Spinner /> : <div className="empty"><p>That community isn’t visible to you.</p><Link to="/app/c" className="link">All communities</Link></div>}</div>;
  const shown = (members.data ?? []).filter((p) => p.id !== me.id).filter((p) => !filter || `${p.display_name} ${p.headline ?? ''}`.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head-row">
          <div className="page-head">
            <h1 className="t-title comm-title"><span className="hue" style={{ ['--hue' as string]: hueFor(c.slug) }} aria-hidden="true" />{c.name}</h1>
            <p className="muted">{c.member_count} members · {POLICY[c.join_policy]}{c.my_role && c.my_role !== 'member' ? ` · You’re ${c.my_role === 'owner' ? 'an owner' : 'a moderator'}` : ''}</p>
          </div>
          {!c.my_status && <button type="button" className="btn btn-primary btn-dense" disabled={jBusy} onClick={async () => { const r = await join(c.id); if (r) toast(r.value.my_status === 'pending' ? 'Request sent.' : `Welcome to ${c.name}.`); }}>{joinLabel(c)}</button>}
          {c.my_status === 'pending' && <span className="status status-warm">Request pending</span>}
        </div>
        <ErrorLine text={errorText(jErr ?? lErr ?? rErr)} />
        <div className="two-col">
          <section className="section" aria-labelledby="members-h">
            <div className="section-head"><h2 className="t-h2" id="members-h">Members</h2><span className="small faint">{member ? `${shown.length} shown` : ''}</span></div>
            {member ? (
              <>
                <div className="field">
                  <label className="sr-only" htmlFor="member-filter">Filter members</label>
                  <input id="member-filter" className="input" type="search" placeholder={`Filter ${c.name} members`} value={filter} onChange={(e) => setFilter(e.target.value)} />
                </div>
                {members.loading && !members.data && <Spinner />}
                <ul className="rows">{shown.map((p) => <li key={p.id}><PersonRow person={p} aside={p.shared_communities.length > 1 ? `${p.shared_communities.length} shared` : ''} /></li>)}</ul>
              </>
            ) : <p className="muted">Members are visible once you’ve joined.</p>}
          </section>
          <aside className="section">
            <div className="aside-block">
              <h2 className="t-h2">Ways to help</h2>
              <p className="small muted">Requests where someone here could use your intro show up in <Link to="/app/intros" className="link">Intros</Link>. Community asks arrive in a later release; there is no feed.</p>
            </div>
            {member && (
              <div className="aside-block">
                <h2 className="t-h2">Your settings here</h2>
                <Toggle checked={routable} label="People here can route intros through me"
                  hint="Turn off to stop appearing as a go-between for members of this community. You can still ask for intros."
                  onChange={async (v) => { setLocalRoutable(v); if (await setRoutable(c.id, v)) toast(v ? 'You can be part of routes here.' : 'You won’t be suggested as a go-between here.'); else setLocalRoutable(!v); }} />
                {rBusy && <Spinner label="Saving" />}
                <button type="button" className="btn btn-danger btn-dense" disabled={lBusy} onClick={async () => { if (window.confirm(`Leave ${c.name}? Routes through this community will stop working for you.`) && (await leave(c.id))) { toast(`You left ${c.name}.`); navigate('/app/c'); } }}>Leave community</button>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
