import { useCallback, useEffect, useState } from 'react';
import { DemoMenu, TourLayer } from '../../components/TourUI';
import { HelpSheet } from '../../components/HelpSheet';
import { IntroMoment } from '../../components/IntroMoment';
import { KarmaEarned } from '../../components/KarmaEarned';
import { KarmaSheet } from '../../components/KarmaSheet';
import { NetworkBuilder } from '../../components/NetworkBuilder';
import { AppShell } from '../../components/Shell';
import { HELP_REQUESTS, type HelpRequest } from '../../data/karma';
import { navigate, usePath } from '../../lib/router';
import { useStore, type EarnResult } from '../../lib/store';
import { TOUR_TARGET, tourVia, useTour } from '../../lib/tour';
import { attributionFor } from '../../components/IntroSheet';
import { ECONOMY } from '../../data/economy';
import { Home } from './Home';
import { DiscoverSheet, NoticesSheet, SearchOverlay } from './Overlays';
import { PipelinePage } from './PipelinePage';
import { ProfileSheet } from './ProfileSheet';

export function PipelineFirst() {
  const path = usePath();
  const { markRead, earned, resetNonce, moment, clearMoment, setMembership, requests, requestKarma } = useStore();
  const tour = useTour();
  const [search, setSearch] = useState<string | null>(null); // null = closed; string = initial query
  const [searchKey, setSearchKey] = useState(0); // a fresh Search each time the tour opens it
  const [notices, setNotices] = useState(false);
  const [discover, setDiscover] = useState(false);
  const [karma, setKarma] = useState(false);
  const [person, setPerson] = useState<{ id: string; via?: string | null } | null>(null);
  const [help, setHelp] = useState<HelpRequest | null>(null);
  const [celebrate, setCelebrate] = useState<EarnResult | null>(null);
  const [build, setBuild] = useState<{ pipeline: string; startWith?: string; batch?: number } | null>(null);

  const sub = path.startsWith('/pipelines/') ? path.split('/')[2] : undefined;
  const openPerson = (id: string, via?: string | null) => { setSearch(null); setNotices(false); setPerson({ id, via }); };

  const nextRequest = useCallback(() => HELP_REQUESTS.find((r) => !earned[r.id]) ?? null, [earned]);

  // Let the tour drive the real screens.
  useEffect(() => {
    tour.setActions({
      go: (p) => navigate(p),
      openSearch: (q) => { setPerson(null); setSearchKey((k) => k + 1); setSearch(q); },
      closeOverlays: () => { setSearch(null); setNotices(false); setDiscover(false); setKarma(false); setPerson(null); setHelp(null); setBuild(null); },
      openBuilder: (pipeline, startWith, batch) => setBuild({ pipeline, startWith, batch }),
      openKarma: () => { setCelebrate(null); setKarma(true); },
      setMembership,
      hasRequest: () => requests.some((r) => r.kind === 'intro' && r.target === TOUR_TARGET && (r.status === 'pending' || r.status === 'completed')),
      ensurePending: () => {
        if (requests.some((r) => r.kind === 'intro' && r.target === TOUR_TARGET && r.status === 'pending')) return;
        const via = tourVia();
        requestKarma({ kind: 'intro', target: TOUR_TARGET, via: [via], message: 'Intro request (tour)', price: ECONOMY.prices.introPerIntermediary, pipeline: attributionFor(via, TOUR_TARGET) });
      },
      nextRequest: () => { const r = nextRequest(); return r ? { id: r.id, pipeline: r.pipeline, postId: r.postId } : null; },
    });
  }, [tour, nextRequest, setMembership, requests, requestKarma]);

  // "Reset demo" closes everything.
  useEffect(() => {
    setSearch(null); setNotices(false); setDiscover(false); setKarma(false); setPerson(null); setHelp(null); setCelebrate(null); setBuild(null);
  }, [resetNonce]);

  return (
    <AppShell>
      {sub
        ? <PipelinePage id={sub} onPerson={openPerson} onHelp={setHelp} onKarma={() => setKarma(true)} onBuild={(pipeline) => setBuild({ pipeline })} />
        : <Home onSearch={() => setSearch('')} onDiscover={() => setDiscover(true)} onPerson={openPerson}
            onKarma={() => setKarma(true)} onHelp={setHelp}
            onNotices={() => { setNotices(true); markRead(); }} />}
      {search !== null && <SearchOverlay key={searchKey} initialQuery={search} onClose={() => setSearch(null)} onPerson={openPerson} />}
      {notices && <NoticesSheet onClose={() => setNotices(false)} onPerson={openPerson} />}
      {discover && <DiscoverSheet onClose={() => setDiscover(false)} />}
      {person && <ProfileSheet key={`${person.id}-${person.via ?? ''}`} id={person.id} via={person.via} onClose={() => setPerson(null)} />}
      {help && <HelpSheet key={help.id} request={help} onClose={() => setHelp(null)} onEarned={setCelebrate} />}
      {build && <NetworkBuilder key={`${build.pipeline}-${build.startWith ?? ''}`} pipelineId={build.pipeline} startWith={build.startWith} batch={build.batch} onClose={() => setBuild(null)} />}
      {karma && <KarmaSheet onClose={() => setKarma(false)} />}
      {celebrate && (
        <KarmaEarned result={celebrate} onClose={() => setCelebrate(null)}
          onStandings={() => { setCelebrate(null); setKarma(true); }} />
      )}
      {moment && (
        <IntroMoment key={`${moment.request.id}-${moment.kind}`} moment={moment} onClose={clearMoment}
          onKarma={() => { clearMoment(); setKarma(true); }} />
      )}
      <TourLayer nextPostId={() => nextRequest()?.postId ?? null} />
      <DemoMenu />
    </AppShell>
  );
}
