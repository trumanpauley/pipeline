import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// Self-hosted Inter (variable weight axis, font-display: swap). Only the subsets a page uses are downloaded (latin here).
import '@fontsource-variable/inter/wght.css';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
