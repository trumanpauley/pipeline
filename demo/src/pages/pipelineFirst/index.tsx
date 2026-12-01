import { useCallback, useEffect, useState } from 'react';
import { DemoMenu, TourLayer } from '../../components/TourUI';
import { HelpSheet } from '../../components/HelpSheet';
import { KarmaEarned } from '../../components/KarmaEarned';
import { KarmaSheet } from '../../components/KarmaSheet';
import { AppShell } from '../../components/Shell';
import { HELP_REQUESTS, type HelpRequest } from '../../data/karma';
import { navigate, usePath } from '../../lib/router';
import { useStore, type EarnResult } from '../../lib/store';
import { useTour } from '../../lib/tour';
import { Home } from './Home';
import { DiscoverSheet, NoticesSheet, SearchOverlay } from './Overlays';
import { PipelinePage } from './PipelinePage';
import { ProfileSheet } from './ProfileSheet';

export function PipelineFirst() {
  const path = usePath();
  const { markRead, earned, resetNonce } = useStore();
  const tour = useTour();
  const [search, setSearch] = useState<string | null>(null); // null = closed; string = initial query
  const [notices, setNotices] = useState(false);
  const [discover, setDiscover] = useState(false);
  const [karma, setKarma] = useState(false);
  const [person, setPerson] = useState<{ id: string; via?: string | null } | null>(null);
  const [help, setHelp] = useState<HelpRequest | null>(null);
  const [celebrate, setCelebrate] = useState<EarnResult | null>(null);

  const sub = path.startsWith('/pipelines/') ? path.split('/')[2] : undefined;
  const openPerson = (id: string, via?: string | null) => { setSearch(null); setNotices(false); setPerson({ id, via }); };

  const nextRequest = useCallback(() => HELP_REQUESTS.find((r) => !earned[r.id]) ?? null, [earned]);

  // Let the tour drive the real screens.
  useEffect(() => {
    tour.setActions({
      go: (p) => navigate(p),
      openSearch: (q) => { setPerson(null); setSearch(q); },
      closeOverlays: () => { setSearch(null); setNotices(false); setDiscover(false); setKarma(false); setPerson(null); setHelp(null); },
      openKarma: () => { setCelebrate(null); setKarma(true); },
      nextRequest: () => { const r = nextRequest(); return r ? { id: r.id, pipeline: r.pipeline, postId: r.postId } : null; },
    });
  }, [tour, nextRequest]);

  // "Reset demo" closes everything.
  useEffect(() => {
    setSearch(null); setNotices(false); setDiscover(false); setKarma(false); setPerson(null); setHelp(null); setCelebrate(null);
  }, [resetNonce]);

  return (
    <AppShell>
      {sub
        ? <PipelinePage id={sub} onPerson={openPerson} onHelp={setHelp} onKarma={() => setKarma(true)} />
        : <Home onSearch={() => setSearch('')} onDiscover={() => setDiscover(true)} onPerson={openPerson}
            onKarma={() => setKarma(true)} onHelp={setHelp}
            onNotices={() => { setNotices(true); markRead(); }} />}
      {search !== null && <SearchOverlay initialQuery={search} onClose={() => setSearch(null)} onPerson={openPerson} />}
      {notices && <NoticesSheet onClose={() => setNotices(false)} onPerson={openPerson} />}
      {discover && <DiscoverSheet onClose={() => setDiscover(false)} />}
      {person && <ProfileSheet key={`${person.id}-${person.via ?? ''}`} id={person.id} via={person.via} onClose={() => setPerson(null)} />}
      {help && <HelpSheet key={help.id} request={help} onClose={() => setHelp(null)} onEarned={setCelebrate} />}
      {karma && <KarmaSheet onClose={() => setKarma(false)} />}
      {celebrate && (
        <KarmaEarned result={celebrate} onClose={() => setCelebrate(null)}
          onStandings={() => { setCelebrate(null); setKarma(true); }} />
      )}
      <TourLayer nextPostId={() => nextRequest()?.postId ?? null} />
      <DemoMenu />
    </AppShell>
  );
}
