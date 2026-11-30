import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { NOTICES, POSTS } from '../data/pipelines';
import type { Notice, Post } from '../data/types';

/**
 * In-memory demo state shared by every prototype. Nothing is sent anywhere:
 * sent introductions, joined Pipelines and new posts live only in this tab.
 */
interface Store {
  joined: string[];
  join: (id: string) => void;
  leave: (id: string) => void;
  posts: Post[];
  addAsk: (pipeline: string, text: string) => void;
  helped: Set<string>;
  toggleHelp: (postId: string) => void;
  intros: Record<string, { via: string | null; message: string }>;
  sendIntro: (target: string, via: string | null, message: string) => void;
  notices: Notice[];
  unread: number;
  markRead: () => void;
}

const Ctx = createContext<Store | null>(null);

const MINE = ['baseball', 'dunster', 'college', 'chess', 'es139', 'intern'];

export function StoreProvider({ children }: { children: ReactNode }) {
  const [joined, setJoined] = useState<string[]>(MINE);
  const [posts, setPosts] = useState<Post[]>(POSTS);
  const [helped, setHelped] = useState<Set<string>>(new Set());
  const [intros, setIntros] = useState<Store['intros']>({});
  const [extra, setExtra] = useState<Notice[]>([]);
  const [read, setRead] = useState(false);

  const join = useCallback((id: string) => setJoined((j) => (j.includes(id) ? j : [...j, id])), []);
  const leave = useCallback((id: string) => setJoined((j) => j.filter((x) => x !== id)), []);

  const addAsk = useCallback((pipeline: string, text: string) => {
    setPosts((p) => [{ id: `me-${Date.now()}`, pipeline, author: 'john', kind: 'ask', text, ago: 'now' }, ...p]);
  }, []);

  const toggleHelp = useCallback((postId: string) => {
    setHelped((h) => {
      const n = new Set(h);
      n.has(postId) ? n.delete(postId) : n.add(postId);
      return n;
    });
  }, []);

  const sendIntro = useCallback((target: string, via: string | null, message: string) => {
    setIntros((i) => ({ ...i, [target]: { via, message } }));
    setExtra((e) => [
      { id: `intro-${target}`, kind: 'intro', person: target, ago: 'now',
        text: via ? 'Your introduction request was sent (simulated).' : 'Your message was sent (simulated).' },
      ...e,
    ]);
    setRead(false);
  }, []);

  const notices = useMemo(() => [...extra, ...NOTICES], [extra]);
  const unread = read ? 0 : notices.length;

  const value: Store = {
    joined, join, leave, posts, addAsk, helped, toggleHelp, intros, sendIntro, notices, unread,
    markRead: () => setRead(true),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
}
