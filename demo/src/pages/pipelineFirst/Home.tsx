import { Avatar, Glyph, Icon } from '../../components/bits';
import { JOHN, PEOPLE_BY_ID } from '../../data/people';
import { PIPELINES_BY_ID, membersOf } from '../../data/pipelines';
import { Link } from '../../lib/router';
import { useStore } from '../../lib/store';

export const cardBg = (hue: [number, number]) =>
  `linear-gradient(145deg, hsl(${hue[0]} 52% 34%) 0%, hsl(${hue[1]} 55% 16%) 100%)`;

export function Home({
  onSearch, onNotices, onDiscover, onPerson,
}: { onSearch: () => void; onNotices: () => void; onDiscover: () => void; onPerson: (id: string) => void }) {
  const { joined, posts, unread } = useStore();
  const mine = joined.map((id) => PIPELINES_BY_ID[id]);
  const recent = posts.filter((p) => joined.includes(p.pipeline)).slice(0, 5);

  return (
    <div className="pf">
      <header className="pf-top">
        <Link to="/pipeline-first" className="pf-brand"><img src="/logo-mark.svg" alt="Pipeline" /></Link>
        <div className="pf-actions">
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
          <h1 className="display small">Hi, John.</h1>
        </div>

        <button className="searchbar" onClick={onSearch}>
          <Icon name="search" size={18} /> Search people, companies, Pipelines
        </button>

        <section>
          <div className="section-head">
            <h2 className="h2">My Pipelines</h2>
            <button className="link" onClick={onDiscover}>Discover</button>
          </div>
          <div className="grid">
            {mine.map((p, i) => {
              const latest = posts.find((x) => x.pipeline === p.id);
              const author = latest && PEOPLE_BY_ID[latest.author];
              const fresh = posts.filter((x) => x.pipeline === p.id && x.ago !== undefined && /^(\d+h|now)$/.test(x.ago)).length;
              return (
                <Link key={p.id} to={`/pipeline-first/${p.id}`} className="card fade-up">
                  <div className="card-art" style={{ background: cardBg(p.hue), animationDelay: `${i * 50}ms` }}>
                    <span className="card-glyph"><Glyph kind={p.kind} size={92} /></span>
                    {fresh > 0 && <span className="card-badge">{fresh} new</span>}
                    <span className="card-icon"><Glyph kind={p.kind} size={22} /></span>
                  </div>
                  <div className="card-body">
                    <h3 className="card-name">{p.name}</h3>
                    <p className="card-meta">{membersOf(p.id).length} people{latest ? ` · ${author?.name.split(' ')[0]} posted ${latest.ago === 'now' ? 'just now' : `${latest.ago} ago`}` : ''}</p>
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
          <div className="section-head"><h2 className="h2">Recent activity</h2></div>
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
