import { useEffect } from 'react';
import { navigate, usePath } from './lib/router';
import { StoreProvider, useStore } from './lib/store';
import { TourProvider } from './lib/tour';
import { PipelineFirst } from './pages/pipelineFirst';

export default function App() {
  const path = usePath();

  // Links from the earlier multi-prototype version: /pipeline-first[/id] → /[pipelines/id]
  useEffect(() => {
    const m = path.match(/^\/pipeline-first(?:\/([a-z0-9-]+))?$/);
    if (m) navigate(m[1] ? `/pipelines/${m[1]}` : '/', true);
  }, [path]);

  return (
    <StoreProvider>
      <WithTour />
    </StoreProvider>
  );
}

function WithTour() {
  const { resetNonce } = useStore();
  return (
    <TourProvider resetNonce={resetNonce}>
      <PipelineFirst />
    </TourProvider>
  );
}
