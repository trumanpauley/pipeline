import { createContext, useContext, type ReactNode } from 'react';
import type { Community, IntroRequest, MyProfile, Relationship } from '../api/types';

export interface AppData {
  me: MyProfile;
  communities: Community[];
  relationships: Relationship[];
  inbox: IntroRequest[];
  /** Unread notifications (v0.3), shown as the one badge on the bell. */
  unread: number;
  query: string;
  setQuery: (q: string) => void;
  toast: (msg: string) => void;
}

const Ctx = createContext<AppData | null>(null);
export function AppDataProvider({ value, children }: { value: AppData; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useAppData(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppData outside provider');
  return v;
}

/** Requests waiting on the signed-in user (forward/decline as intermediary, accept/confirm as target). */
export const actionable = (inbox: IntroRequest[]) => inbox.filter((i) => i.status === 'pending' || i.status === 'forwarded' || i.status === 'accepted').length;
