import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Self-hosted Inter (variable weight axis, font-display: swap). Only the subsets a page uses are downloaded.
import '@fontsource-variable/inter/wght.css';
import './styles/app.css';
import './styles/m4.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
