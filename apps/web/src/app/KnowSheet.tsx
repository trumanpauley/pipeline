import { useId, useState } from 'react';
import type { PublicProfile, Relationship, Visibility } from '../api/types';
import { useApi, useMutation } from '../lib/backend';
import { firstName } from '../lib/hooks';
import { BANDS, bandOf, comfortQuestion } from '../core/comfort';
import { Avatar, Icon, Segmented, Sheet } from '../components/ui';
import { useAppData } from './AppContext';
import { ApiErrorLine } from './ErrorNotice';
import { CONSENT_ALWAYS, CONSENT_LEVELS, consentExplain } from './consent';

/**
 * "I know them": classify someone you found in search or a community. Comfort is private and shown as
 * words; route consent is its own explicit choice and starts at "Only me" for a new relationship (P1).
 * Editing an existing relationship from here changes comfort only and keeps its consent.
 */
export function KnowSheet({ person, existing, onClose }: { person: PublicProfile; existing?: Relationship; onClose: () => void }) {
  const api = useApi();
  const { toast } = useAppData();
  const first = firstName(person.display_name);
  const [comfort, setComfort] = useState<number | null>(existing?.comfort ?? null);
  const [consent, setConsent] = useState<Visibility>(existing?.route_consent ?? 'private');
  const [save, busy, err] = useMutation(api.relationshipSet);
  const qId = useId();
  const band = bandOf(comfort);

  return (
    <Sheet onClose={onClose}>
      <div className="page-head">
        <h2 className="t-title">{existing ? `How you know ${first}` : `You know ${first}`}</h2>
        <p className="small muted"><Icon name="lock" size={12} /> Private and one-way. {first} is never told.</p>
      </div>
      <div className="know-person"><Avatar person={person} size={40} /><span className="row-main"><span className="t-strong">{person.display_name}</span><span className="row-sub">{person.headline}</span></span></div>
      <div className="field">
        <span className="field-label" id={qId}>{comfortQuestion(first)}</span>
        <div className="bands" role="radiogroup" aria-labelledby={qId}>
          {BANDS.map((b) => (
            <button key={b.band} type="button" role="radio" aria-checked={band === b.band} onClick={() => setComfort(b.value)}>{b.label}</button>
          ))}
        </div>
      </div>
      {!existing && (
        <fieldset className="vis-opts">
          <legend>Who may be routed through you and {first}</legend>
          <Segmented size="sm" label={`Route consent for ${first}`} value={consent} onChange={setConsent}
            options={CONSENT_LEVELS.map((l) => ({ value: l.value, label: l.label }))} />
          <span className="field-hint">{consentExplain(consent)} {CONSENT_ALWAYS}</span>
        </fieldset>
      )}
      {existing && <p className="small faint">Routing through this relationship stays as it is. Change it in Privacy and consent.</p>}
      <ApiErrorLine error={err} />
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={busy || comfort === null || (existing && comfort === existing.comfort)}
          onClick={async () => {
            if (comfort === null) return;
            // P1: an existing relationship keeps its consent (null); a new one gets the explicit choice above.
            const r = await save(person.id, comfort, existing?.closeness ?? null, existing ? null : consent);
            if (r) { toast(existing ? 'Saved privately.' : `Added ${first}. Only you can see how you rated them.`); onClose(); }
          }}>{existing ? 'Save' : `Add ${first}`}</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  );
}
