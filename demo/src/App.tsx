import { usePath } from './lib/router';
import { StoreProvider } from './lib/store';
import { Select } from './pages/Select';
import { Placeholder } from './pages/Placeholder';
import { PipelineFirst } from './pages/pipelineFirst';

export default function App() {
  const path = usePath();
  const root = path.split('/')[1] ?? '';

  return (
    <StoreProvider>
      {root === 'pipeline-first' ? <PipelineFirst />
        : root === 'search-first' || root === 'grid-first' || root === 'assistant-first' ? <Placeholder slug={root} />
          : <Select />}
    </StoreProvider>
  );
}
