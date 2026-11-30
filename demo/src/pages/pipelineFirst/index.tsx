import { useState } from 'react';
import { ProtoShell } from '../../components/Shell';
import { usePath } from '../../lib/router';
import { useStore } from '../../lib/store';
import { Home } from './Home';
import { DiscoverSheet, NoticesSheet, SearchOverlay } from './Overlays';
import { PipelinePage } from './PipelinePage';
import { ProfileSheet } from './ProfileSheet';

export function PipelineFirst() {
  const path = usePath();
  const { markRead } = useStore();
  const [search, setSearch] = useState(false);
  const [notices, setNotices] = useState(false);
  const [discover, setDiscover] = useState(false);
  const [person, setPerson] = useState<string | null>(null);

  const sub = path.split('/')[2];
  const openPerson = (id: string) => { setSearch(false); setNotices(false); setPerson(id); };

  return (
    <ProtoShell current="pipeline-first">
      {sub
        ? <PipelinePage id={sub} onPerson={openPerson} />
        : <Home onSearch={() => setSearch(true)} onDiscover={() => setDiscover(true)} onPerson={openPerson}
            onNotices={() => { setNotices(true); markRead(); }} />}
      {search && <SearchOverlay onClose={() => setSearch(false)} onPerson={openPerson} />}
      {notices && <NoticesSheet onClose={() => setNotices(false)} onPerson={openPerson} />}
      {discover && <DiscoverSheet onClose={() => setDiscover(false)} />}
      {person && <ProfileSheet key={person} id={person} onClose={() => setPerson(null)} />}
    </ProtoShell>
  );
}
