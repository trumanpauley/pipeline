import { KarmaMark } from './KarmaMark';
import { PEOPLE_BY_ID, subtitle } from '../data/people';
import { useStore } from '../lib/store';
import { useTour } from '../lib/tour';
import { Avatar, Sheet } from './bits';
import { ComfortRater } from './ComfortDial';

/** Privately set or update how comfortable you would feel reaching out to one person. */
export function ComfortSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { comfort, rate } = useStore();
  const tour = useTour();
  const p = PEOPLE_BY_ID[id];
  const entry = comfort[id];
  return (
    <Sheet onClose={onClose}>
      <div className="rate-head">
        <Avatar person={p} size={56} />
        <div><h2 className="title">{p.name}</h2><p className="muted">{subtitle(p)}</p><KarmaMark person={p.id} /></div>
      </div>
      <ComfortRater person={p} initial={entry?.kind === 'rated' ? entry.value : undefined} submitLabel="Save"
        onSubmit={(value) => { rate(id, { kind: 'rated', value }); tour.emit('rated'); onClose(); }}
        onUnknown={() => { rate(id, { kind: 'unknown' }); onClose(); }} />
    </Sheet>
  );
}
