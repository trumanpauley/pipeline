import type { ReactNode } from 'react';
import { SimBadge } from './bits';

/** Wraps the app and keeps the "fictional data" badge visible on every screen. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="proto">
      {children}
      <div className="sim-corner"><SimBadge /></div>
    </div>
  );
}
