import { useId, useRef, useState } from 'react';
import type { IntroRequest, MyProfile, PublicProfile, Relationship, Route } from '../api/types';
import { useApi, useBackend, useMutation } from '../lib/backend';
import { firstName, fmt, newKey } from '../lib/hooks';
import { Link } from '../lib/router';
import { Avatar, ErrorLine, Icon } from '../components/ui';
import { errorCopy, useSessionGuard } from './errors';
import { bandLabel, bandOf } from '../core/comfort';
import { firstAsk, introDraft, isDirect, priceText, routeSentence } from './routeText';
import { StatusTimeline } from './StatusTimeline';

/**
 * Compose → price and funding → sent. Sending holds karma in escrow; it is refunded in full if the
 * intro isn't completed. One idempotency key per composer, so a double tap never holds twice.
 *
 * The server re-checks the route with SAVED data only (contract §6). If the route came from an unsaved
 * comfort what-if, the comfort is saved first (privately) and then the request is sent.
 */
export function IntroComposer({ route, target, me, onBack, onSent, pendingComfort }: {
  route: Route; target: PublicProfile; me: MyProfile; onBack: () => void; onSent?: (i: IntroRequest) => void;
  pendingComfort?: { rel: Relationship; value: number } | null;
}) {
  const api = useApi();
  const { invalidate } = useBackend();
  const direct = isDirect(route);
  const [text, setText] = useState(() => introDraft(route, target));
  const options = route.funding_options;
  const full = options.filter((o) => o.covers >= route.price);
  const [fund, setFund] = useState(() => {
    if (route.price === 0) return 'personal';
    const org = full.find((o) => o.account === 'organization');
    return org ? `organization:${org.org_id}` : full[0] ? 'personal' : '';
  });
  const key = useRef(newKey('intro'));
  const [send, sending, error] = useMutation(api.introRequest);
  const [saveComfort, saving, saveError] = useMutation(api.relationshipSet);
  const busy = sending || saving;
  const [sent, setSent] = useState<IntroRequest | null>(null);
  const msgId = useId();
  const first = firstName(firstAsk(route, target).display_name);
  const pendingFirst = pendingComfort ? firstName(pendingComfort.rel.person.display_name) : '';

  const submit = async () => {
    if (pendingComfort) {
      const { rel, value } = pendingComfort;
      // P1: saving comfort keeps the relationship's route consent as it is.
      if (!(await saveComfort(rel.person.id, value, rel.closeness, null))) return;
    }
    const [account, orgId] = fund.split(':') as ['personal' | 'organization', string | undefined];
    const r = await send(target.id, route.id, text.trim(), account, orgId ?? null, key.current);
    if (r) { setSent(r.value); onSent?.(r.value); invalidate(); }
  };
  useSessionGuard(error, saveError);
  const errText = errorCopy(error ?? saveError, 'intro', firstName(target.display_name));

  if (sent) {
    const opt = options.find((o) => (o.account === 'personal' ? fund === 'personal' : fund === `organization:${o.org_id}`));
    return (
      <div className="composer" role="status" aria-live="polite">
        <div className="sent-head">
          <span className="sent-check"><Icon name="check" size={22} stroke={2.2} /></span>
          <h2 className="t-title">Request sent to {first}</h2>
          <p className="muted">{direct ? `${first} can accept or decline. If ${first} declines, nobody else is told.` : `${first} can pass it on or decline. Either way, nobody is told who said no.`}</p>
        </div>
        {sent.price > 0 && (
          <dl className="kv">
            <dt>Held</dt><dd><span className="price"><Icon name="zap" size={13} />{sent.price}</span></dd>
            <dt>Paid from</dt><dd>{opt?.account === 'organization' ? opt.label.replace('Covered by ', '') : 'Your karma'}</dd>
            <dt>If it doesn’t happen</dt><dd>Refunded in full</dd>
          </dl>
        )}
        <StatusTimeline intro={sent} />
        <div className="actions">
          <Link to="/app/intros" className="btn btn-primary">See it in Intros</Link>
          <button type="button" className="btn btn-secondary" onClick={onBack}>Back to routes</button>
        </div>
      </div>
    );
  }

  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); if (!busy && fund && text.trim()) submit(); }}>
      <button type="button" className="back" onClick={onBack}><Icon name="back" size={16} /> Routes</button>
      <div className="page-head">
        <h2 className="t-title">{direct ? `Ask ${first} directly` : `Ask ${first} for an intro`}</h2>
        <p className="small muted">{routeSentence(route, target)}</p>
      </div>
      <div className="chain" aria-hidden="true">
        <Avatar person={me} size={28} tone="you" />
        {route.people.map((p) => <span key={p.id} className="chain"><span className="link-line" /><Avatar person={p} size={28} /></span>)}
        <span className="link-line" /><Avatar person={target} size={28} tone="target" />
      </div>
      <div className="field">
        <label htmlFor={msgId}>Message to {first}</label>
        <textarea id={msgId} className="input" rows={6} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
        <span className="field-hint">{first} sees this message and your public profile. Nothing about your private ratings is shared.</span>
      </div>
      {pendingComfort && (
        <p className="hold-note"><Icon name="lock" size={15} />Sending saves your comfort with {pendingFirst} as “{bandLabel(bandOf(pendingComfort.value))}”. Only you can see it.</p>
      )}
      {route.price > 0 && <fieldset className="fund">
        <legend>How to cover {route.price} karma</legend>
        {options.map((o) => {
          const v = o.account === 'personal' ? 'personal' : `organization:${o.org_id}`;
          const short = o.covers < route.price;
          return (
            <label key={v} className="fund-opt">
              <input type="radio" name="fund" value={v} checked={fund === v} disabled={short} onChange={() => setFund(v)} />
              <span className="grow">
                <span className="t-strong">{o.label}</span>
                <span className="small faint">{o.account === 'personal' ? `Balance ${fmt(me.karma_balance)}${short ? ' · not enough for this one' : ''}` : short ? 'Not enough left in this budget' : 'Your organisation’s budget covers it'}</span>
              </span>
              <span className="price"><Icon name="zap" size={13} />{Math.min(o.covers, route.price)}</span>
            </label>
          );
        })}
      </fieldset>}
      <p className="hold-note"><Icon name="refund" size={15} />{route.price > 0 ? 'Held until the intro is completed, and refunded in full if it isn’t.' : `Free: you already know ${first}, so no karma is held.`}</p>
      <ErrorLine text={errText} />
      {error?.code === 'consent_required' && <button type="button" className="btn btn-secondary" onClick={onBack}>See current routes</button>}
      {error?.code === 'duplicate_request' && <Link to="/app/intros" className="btn btn-secondary">Open Intros</Link>}
      <button className="btn btn-primary btn-block" disabled={busy || !fund || !text.trim()}>
        <Icon name="send" size={16} /> Send request <span className="btn-sub">· {priceText(route)}</span>
      </button>
    </form>
  );
}
