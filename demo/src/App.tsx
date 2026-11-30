import { useEffect } from 'react';
import { navigate, usePath } from './lib/router';
import { StoreProvider } from './lib/store';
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
      <PipelineFirst />
    </StoreProvider>
  );
}
