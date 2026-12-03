import { ENTERPRISE } from '../../lib/mode';
import { useMemo, useState } from 'react';
import { Avatar, AvatarStack, Glyph, Icon } from '../../components/bits';
import { KarmaMark } from '../../components/KarmaMark';
import { InfoTip, PageTip } from '../../components/Hint';
import { KARMA_VALUES, rankOf, REQUESTS_BY_POST, type HelpRequest } from '../../data/karma';
import { contextLine, openTo } from '../../data/context';
import { routesTo } from '../../data/graph';
import { JOHN, JOHN_ID, PEOPLE_BY_ID, subtitle } from '../../data/people';
import { OPPORTUNITIES, PIPELINES_BY_ID, memberCount, membersOf } from '../../data/pipelines';
import { Link } from '../../lib/router';
import { useStore } from '../../lib/store';
import { cardBg } from './Home';

type Tab = 'updates' | 'members' | 'opportunities';
type Sort = 'recommended' | 'recent' | 'open';

export function PipelinePage({ id, onPerson, onHelp, onKarma, onBuild }: {
  id: string; onPerson: (id: string) => void; onHelp: (r: HelpRequest) => void; onKarma: () => void; onBuild: (pipelineId: string) => void;
}) {
  const pipe = PIPELINES_BY_ID[id];
  const { posts, addAsk, helped, toggleHelp, joined, pipelineKarma, earned, comfort } = useStore();
  const [tab, setTab] = useState<Tab>('updates');
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('recommended');

  const members = useMemo(() => membersOf(id), [id]);
  const feed = posts.filter((p) => p.pipeline === id);
  const opps = OPPORTUNITIES.filter((o) => o.pipeline === id);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = members.filter((p) => p.id !== JOHN_ID && (!term ||
      [p.name, p.title, p.org, ...p.interests, ...p.experience.map((e) => e.org)].join(' ').toLowerCase().includes(term)));
    // "Recommended" is how reachable someone is for you: confirmed paths, shared Pipelines, and your private comfort answers.
    const reach = new Map(list.map((p) => [p.id, routesTo(p.id, comfort)[0]?.score ?? 0]));
    return list.sort((a, b) =>
      sort === 'recommended' ? (reach.get(b.id) ?? 0) - (reach.get(a.id) ?? 0)
        : sort === 'recent' ? (b.gradYear ?? 0) - (a.gradYear ?? 0)
          : openTo(b).length - openTo(a).length || (reach.get(b.id) ?? 0) - (reach.get(a.id) ?? 0));
  }, [members, q, sort, comfort]);

  if (!pipe || !joined.includes(id)) {
    return (
      <div className="pf"><main className="pf-main">
        <p className="muted">That Pipeline is not in your list.</p>
        <Link to="/" className="btn btn-primary inline">Back to My Pipelines</Link>
      </main></div>
    );
  }

  const featured = members.filter((p) => p.id !== JOHN_ID).sort((a, b) => b.bond - a.bond).slice(0, 4);

  return (
    <div className="pf">
      <header className="pf-hero" style={{ background: cardBg(pipe.hue) }}>
        <span className="hero-glyph"><Glyph kind={pipe.kind} size={220} /></span>
        <div className="pf-hero-top">
          <Link to="/" className="icon-btn on-art" label="Back"><Icon name="back" /></Link>
        </div>
        <div className="pf-hero-body">
          <h1 className="display small">{pipe.name}</h1>
          <p className="hero-sub">{pipe.tagline}</p>
          <div className="hero-meta">
            <AvatarStack people={featured} />
            <span>{memberCount(pipe).toLocaleString('en-US')} {ENTERPRISE ? 'members' : 'people'}</span>
          </div>
          <button className="karma-tag" onClick={onKarma} aria-label={`${pipe.name} karma ${pipelineKarma[id]}, rank ${rankOf(pipelineKarma, id)}. Open standings`}>
            <Icon name="zap" size={14} />
            <b key={pipelineKarma[id]}>{(pipelineKarma[id] ?? 0).toLocaleString('en-US')}</b> Pipeline karma · #{rankOf(pipelineKarma, id)} of {Object.keys(pipelineKarma).length}
          </button>
        </div>
      </header>

      <nav className="tabs" role="tablist">
        {(['updates', 'members', 'opportunities'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab ${tab === t ? 'is-on' : ''}`} onClick={() => setTab(t)}>
            {t === 'updates' ? 'Updates' : t === 'members' ? 'People' : 'Opportunities'}
          </button>
        ))}
        <span className="tabs-info"><InfoTip id={tab === 'updates' ? 'tab-updates' : tab === 'members' ? 'tab-members' : 'tab-opportunities'} /></span>
      </nav>

      <main className="pf-main">
        <PageTip id="pipeline" />
        {tab === 'updates' && (
          <>
            <form className="composer" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { addAsk(id, draft.trim()); setDraft(''); } }}>
              <Avatar person={JOHN} size={36} />
              <input className="input" placeholder={`Ask ${pipe.name} for help or an introduction`} value={draft}
                onChange={(e) => setDraft(e.target.value)} aria-label="Ask the community" />
              <button className="btn btn-primary compact" disabled={!draft.trim()}>Ask</button>
            </form>
            <ul className="posts">
              {feed.map((post) => {
                const a = PEOPLE_BY_ID[post.author];
                const hs = (post.helpers ?? []).map((h) => PEOPLE_BY_ID[h]);
                const on = helped.has(post.id);
                return (
                  <li key={post.id} className="post fade-up">
                    <button className="post-head" onClick={() => a.id !== JOHN_ID && onPerson(a.id)}>
                      <Avatar person={a} size={40} />
                      <span><strong>{a.name}</strong><span className="fine">{subtitle(a)} · {post.ago === 'now' ? 'now' : `${post.ago} ago`}</span></span>
                      <span className={`kind kind-${post.kind}`}>{post.kind === 'ask' ? 'Ask' : post.kind === 'win' ? 'Win' : post.kind === 'event' ? 'Event' : 'Update'}</span>
                    </button>
                    <p className="post-text">{post.text}</p>
                    {REQUESTS_BY_POST[post.id] ? (() => {
                      const req = REQUESTS_BY_POST[post.id];
                      const pts = KARMA_VALUES[req.kind].points;
                      return (
                        <div className="post-foot">
                          <span className="fine">{earned[req.id] ? 'Confirmed by ' + a.name.split(' ')[0] : `${KARMA_VALUES[req.kind].label} earns +${pts} karma`}</span>
                          {earned[req.id]
                            ? <span className="chip solid"><Icon name="check" size={14} /> You helped</span>
                            : <button className="chip solid" data-tour={`help-${post.id}`} onClick={() => onHelp(req)}>
                              {KARMA_VALUES[req.kind].verb}
                            </button>}
                        </div>
                      );
                    })() : post.author !== JOHN_ID && (
                      <div className="post-foot">
                        {hs.length > 0 && <span className="fine"><AvatarStack people={hs} size={20} /> &nbsp;{hs.length} offered to help</span>}
                        <button className={`chip ${on ? 'solid' : ''}`} onClick={() => toggleHelp(post.id)}>
                          {on ? <><Icon name="check" size={14} /> Interested</> : post.kind === 'ask' ? 'I can help' : 'Interested'}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {tab === 'members' && (
          <>
            <div className="filters">
              <button className="build-btn" onClick={() => onBuild(id)} data-tour="build-btn">
                <span className="build-ico"><Icon name="network" size={18} /></span>
                <span className="grow"><strong>Build your network</strong><span className="fine">Privately rate who you would reach out to</span></span>
                <Icon name="lock" size={14} />
              </button>
              <input className="input" placeholder="Search by name, company, interest" value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="seg" role="group" aria-label="Sort">
                {([['recommended', 'Recommended'], ['open', 'Open to help'], ['recent', 'Newest']] as [Sort, string][]).map(([k, l]) => (
                  <button key={k} className={sort === k ? 'is-on' : ''} onClick={() => setSort(k)}>{l}</button>
                ))}
              </div>
            </div>
            <ul className="people">
              {shown.map((p) => (
                <li key={p.id}>
                  <button className="person" onClick={() => onPerson(p.id)}>
                    <Avatar person={p} size={46} />
                    <span className="person-main">
                      <span className="namerow"><strong>{p.name}</strong><KarmaMark person={p.id} /></span>
                      <span className="fine">{subtitle(p)}</span>
                      <span className="fine">{[p.gradYear ? `Class of ${p.gradYear}` : null, contextLine(p.id) || null].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                </li>
              ))}
              {!shown.length && <p className="muted">No one matches that search.</p>}
            </ul>
          </>
        )}

        {tab === 'opportunities' && (
          <ul className="opps">
            {opps.length === 0 && <p className="muted">No open opportunities right now.</p>}
            {opps.map((o) => {
              const a = PEOPLE_BY_ID[o.by];
              return (
                <li key={o.id}>
                  <button className="opp" onClick={() => onPerson(a.id)}>
                    <span className="kind kind-ask">{o.type}</span>
                    <strong className="opp-title">{o.title}</strong>
                    <span className="fine">{o.org}</span>
                    <span className="opp-text">{o.text}</span>
                    <span className="opp-by"><Avatar person={a} size={24} /> <span className="fine">via {a.name}</span></span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
