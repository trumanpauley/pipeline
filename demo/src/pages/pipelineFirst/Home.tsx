import { ENTERPRISE } from '../../lib/mode';
import { Avatar, Glyph, Icon } from '../../components/bits';
import { InfoTip } from '../../components/Hint';
import { HELP_REQUESTS, KARMA_VALUES, type HelpRequest } from '../../data/karma';
import { JOHN, PEOPLE_BY_ID } from '../../data/people';
import { PIPELINES_BY_ID, memberCount } from '../../data/pipelines';
import { Link } from '../../lib/router';
import { useStore } from '../../lib/store';

export const cardBg = (hue: [number, number]) =>
  `linear-gradient(145deg, hsl(${hue[0]} 52% 34%) 0%, hsl(${hue[1]} 55% 16%) 100%)`;

export function Home({
  onSearch, onNotices, onDiscover, onPerson, onKarma, onHelp,
}: {
  onSearch: () => void; onNotices: () => void; onDiscover: () => void; onPerson: (id: string) => void;
  onKarma: () => void; onHelp: (r: HelpRequest) => void;
}) {
  const { joined, posts, unread, availableKarma: personalKarma, earned, institution } = useStore();
  // Enterprise: the chip shows the company's allocated Karma, which is separate from lifetime Karma earned.
  const availableKarma = ENTERPRISE ? institution.available : personalKarma;
  const open = HELP_REQUESTS.filter((r) => joined.includes(r.pipeline) && !earned[r.id]).slice(0, 3);
  const mine = joined.map((id) => PIPELINES_BY_ID[id]);
  const recent = posts.filter((p) => joined.includes(p.pipeline)).slice(0, 5);

  return (
    <div className="pf">
      <header className="pf-top">
        <Link to="/" className="pf-brand"><img src="/logo-mark.svg" alt="Pipeline" /></Link>
        <div className="pf-actions">
          <button key={availableKarma} className="karma-chip" onClick={onKarma} aria-label={`${ENTERPRISE ? 'Company Karma allocation' : 'Your karma'}: ${availableKarma}. Open karma`} data-tour="karma-chip">
            <Icon name="zap" size={15} />{availableKarma.toLocaleString('en-US')}
          </button>
          <button className="icon-btn" onClick={onSearch} aria-label="Search"><Icon name="search" /></button>
          <button className="icon-btn bell" onClick={onNotices} aria-label={`Notifications${unread ? `, ${unread} new` : ''}`}>
            <Icon name="bell" />{unread > 0 && <span className="bell-dot">{unread}</span>}
          </button>
          <Avatar person={JOHN} size={34} />
        </div>
      </header>

      <main className="pf-main">
        <div className="pf-title fade-up">
          <p className="eyebrow">Welcome back</p>
          <h1 className="display small">Hi, {JOHN.name.split(' ')[0]}.</h1>
          {ENTERPRISE && <p className="fine pf-role">{JOHN.title} · {JOHN.org}</p>}
        </div>

        <button className="searchbar" onClick={onSearch}>
          <Icon name="search" size={18} /> Search people, companies, Pipelines
        </button>

        <section>
          <div className="section-head">
            <h2 className="h2">My Pipelines <InfoTip id="home-pipelines" /></h2>
            <button className="link" onClick={onDiscover}>Discover</button>
          </div>
          <div className="grid" data-tour="pipelines">
            {mine.map((p, i) => {
              const latest = posts.find((x) => x.pipeline === p.id);
              const author = latest && PEOPLE_BY_ID[latest.author];
              const fresh = posts.filter((x) => x.pipeline === p.id && x.ago !== undefined && /^(\d+h|now)$/.test(x.ago)).length;
              return (
                <Link key={p.id} to={`/pipelines/${p.id}`} className="card fade-up" dataTour={i === 0 ? 'pipeline-card' : undefined}>
                  <div className="card-art" style={{ background: cardBg(p.hue), animationDelay: `${i * 50}ms` }}>
                    <span className="card-glyph"><Glyph kind={p.kind} size={92} /></span>
                    {fresh > 0 && <span className="card-badge">{fresh} new</span>}
                    <span className="card-icon"><Glyph kind={p.kind} size={22} /></span>
                  </div>
                  <div className="card-body">
                    <h3 className="card-name">{p.name}</h3>
                    <p className="card-meta">{memberCount(p).toLocaleString('en-US')} {ENTERPRISE ? 'members' : 'people'}{latest ? ` · ${author?.name.split(' ')[0]} posted ${latest.ago === 'now' ? 'just now' : `${latest.ago} ago`}` : ''}</p>
                  </div>
                </Link>
              );
            })}
            <button className="card card-add" onClick={onDiscover}>
              <span className="card-add-in"><Icon name="plus" size={26} /><span>Find more Pipelines</span></span>
            </button>
          </div>
        </section>

        <section>
          <div className="section-head">
            <h2 className="h2">Ways to help <InfoTip id="home-help" /></h2>
            <button className="link" onClick={onKarma}>Your karma</button>
          </div>
          {open.length > 0 ? (
            <ul className="help-list">
              {open.map((r) => {
                const a = PEOPLE_BY_ID[r.asker];
                const post = posts.find((x) => x.id === r.postId);
                return (
                  <li key={r.id} className="help-card fade-up">
                    <Avatar person={a} size={38} />
                    <div className="grow">
                      <span><strong>{a.name}</strong> <span className="fine inline">in {PIPELINES_BY_ID[r.pipeline].name}</span></span>
                      <span className="help-snippet">{post?.text}</span>
                    </div>
                    <button className="chip solid" onClick={() => onHelp(r)}>
                      {KARMA_VALUES[r.kind].verb} · +{KARMA_VALUES[r.kind].points}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted caught-up"><Icon name="check" size={16} /> You have helped everyone for now. Thank you.</p>
          )}
        </section>

        <section>
          <div className="section-head"><h2 className="h2">Recent activity <InfoTip id="home-activity" /></h2></div>
          <ul className="activity">
            {recent.map((post) => {
              const a = PEOPLE_BY_ID[post.author];
              const p = PIPELINES_BY_ID[post.pipeline];
              return (
                <li key={post.id}>
                  <button className="activity-row" onClick={() => onPerson(a.id)}>
                    <Avatar person={a} size={38} />
                    <span className="activity-text">
                      <span><strong>{a.name}</strong> <span className="fine">in {p.name} · {post.ago === 'now' ? 'now' : `${post.ago} ago`}</span></span>
                      <span className="activity-body">{post.text}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </main>
    </div>
  );
}
