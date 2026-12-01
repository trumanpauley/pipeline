import { useRef, useState } from 'react';
import { KARMA_VALUES, type HelpRequest } from '../data/karma';
import { PEOPLE_BY_ID, subtitle } from '../data/people';
import { PIPELINES_BY_ID } from '../data/pipelines';
import { useStore, type EarnResult } from '../lib/store';
import { useTour } from '../lib/tour';
import { Avatar, Icon, Sheet } from './bits';
import { firstName } from './NetworkGraph';

const KIND_ICON = { answer: 'question', intro: 'handshake', referral: 'briefcase' } as const;

/** Helping, end to end: write the reply, wait for the other person to confirm, earn karma once. */
export function HelpSheet({ request, onClose, onEarned }: {
  request: HelpRequest; onClose: () => void; onEarned: (r: EarnResult) => void;
}) {
  const { posts, earned, earn } = useStore();
  const tour = useTour();
  const asker = PEOPLE_BY_ID[request.asker];
  const other = request.connect ? PEOPLE_BY_ID[request.connect] : null;
  const post = posts.find((p) => p.id === request.postId);
  const pts = KARMA_VALUES[request.kind].points;
  const already = earned[request.id] != null;
  const [text, setText] = useState(request.draft);
  const [sent, setSent] = useState(false);
  const busy = useRef(false);

  const title = request.kind === 'answer' ? `Answer ${firstName(asker.name)}’s question`
    : request.kind === 'intro' ? `Introduce ${firstName(asker.name)} to ${firstName(other!.name)}`
      : `Refer ${firstName(asker.name)} to ${request.org}`;
  const cta = request.kind === 'answer' ? 'Send answer' : request.kind === 'intro' ? 'Send introduction' : 'Send referral';

  const send = () => {
    if (busy.current || already) return;
    busy.current = true;
    setSent(true);
    tour.emit('helpSent');
    // Simulated: the other person confirms a moment later, and only then does karma arrive.
    window.setTimeout(() => {
      const r = earn(request);
      onClose();
      if (r) onEarned(r);
    }, 1900);
  };

  return (
    <Sheet onClose={onClose}>
      <div className="help-head">
        <span className="help-ico"><Icon name={KIND_ICON[request.kind]} size={22} /></span>
        <div>
          <h2 className="title">{title}</h2>
          <p className="fine">{PIPELINES_BY_ID[request.pipeline].name} · <span className="karma-pill">+{pts} karma</span></p>
        </div>
      </div>

      <div className="quote">
        <Avatar person={asker} size={34} />
        <div><strong>{asker.name}</strong><span className="fine">{subtitle(asker)}</span><p>{post?.text}</p></div>
      </div>

      {other && (
        <div className="intro-pair" aria-hidden="true">
          <Avatar person={asker} size={46} />
          <svg viewBox="0 0 120 30" className="pair-arc"><path d="M4 24 Q60 -8 116 24" /><circle cx="60" cy="8.5" r="3" /></svg>
          <Avatar person={other} size={46} />
        </div>
      )}

      {already ? (
        <div className="sent"><Icon name="check" />You helped {firstName(asker.name)}. +{pts} karma earned.</div>
      ) : (
        <>
          <label className="fine" htmlFor="help-text">{request.kind === 'answer' ? 'Your answer' : request.kind === 'intro' ? 'Your introduction' : 'Your referral note'}</label>
          <textarea id="help-text" className="input textarea" rows={6} value={text} disabled={sent} onChange={(e) => setText(e.target.value)} />
          {sent ? (
            <div className="waiting" role="status">
              <span className="wait-dots"><i /><i /><i /></span>
              Sent. Waiting for {firstName(asker.name)}{other ? ' and ' + firstName(other.name) : ''} to confirm (simulated)…
            </div>
          ) : (
            <>
              <button className="btn btn-primary" onClick={send} disabled={!text.trim()}>
                <Icon name="send" size={16} />&nbsp;{cta} (simulated)
              </button>
              <p className="fine center">Karma is added only after they confirm it helped.</p>
            </>
          )}
        </>
      )}
    </Sheet>
  );
}
