import type { ReactNode } from 'react';
import { SimBadge } from './bits';
import { ModeToggle } from './ModeToggle';

/** Wraps the app and keeps the "fictional data" badge visible on every screen. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="proto">
      <ModeToggle />
      {children}
      <div className="sim-corner"><SimBadge /></div>
    </div>
  );
}
