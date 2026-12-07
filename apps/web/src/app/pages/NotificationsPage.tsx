import type { Notification, NotificationKind } from '../../api/types';
import { useApi, useMutation, useQuery } from '../../lib/backend';
import { relDays } from '../../lib/hooks';
import { navigate } from '../../lib/router';
import { Icon, Spinner, type IconName } from '../../components/ui';
import { useAppData } from '../AppContext';
import { ApiErrorLine, LoadProblem } from '../ErrorNotice';

/** One quiet icon per kind of event. Status is always in the words too, never the icon alone. */
const KIND_ICON: Record<NotificationKind, IconName> = {
  intro_received: 'inbox', intro_forwarded_to_you: 'inbox', intro_accepted: 'check', intro_completed: 'check',
  intro_closed: 'refund', intro_expired: 'clock', intro_reward: 'zap', intro_refund: 'refund',
  dispute_opened: 'shield', dispute_resolved: 'shield', join_request: 'userplus', join_approved: 'users', karma_correction: 'zap',
};

/**
 * /app/notifications: the inbox of things that happened to you. Not a feed: every row is about you and
 * leads somewhere you can act or check. Opening a row marks it read.
 */
export function NotificationsPage() {
  const api = useApi();
  const { unread, communities } = useAppData();
  const list = useQuery(() => api.notificationsList(50, null), []);
  const [markRead, busy, err] = useMutation(api.notificationsMarkRead);
  const items = list.data ?? [];

  const open = async (n: Notification) => {
    if (!n.read_at) await markRead([n.id]);
    if (n.intro_id) navigate(`/app/intros/${n.intro_id}`);
    else if (n.community_id) {
      // The community may be one the reader just joined; fall back to the communities index.
      const c = communities.find((x) => x.id === n.community_id);
      navigate(c ? `/app/c/${c.slug}` : '/app/c');
    }
  };

  return (
    <div className="page">
      <div className="page-inner page-narrow">
        <div className="page-head-row">
          <div className="page-head">
            <h1 className="t-title">Notifications</h1>
            <p className="muted" aria-live="polite">{unread ? `${unread} unread` : 'You’re all caught up.'}</p>
          </div>
          {unread > 0 && <button type="button" className="btn btn-secondary btn-dense" disabled={busy} onClick={() => markRead(null)}>Mark all as read</button>}
        </div>
        <ApiErrorLine error={err} />
        {list.loading && !list.data && <Spinner />}
        {list.error && <LoadProblem error={list.error} onRetry={list.reload} what="Notifications" />}
        {list.data && items.length === 0 && (
          <div className="empty">
            <p>No notifications yet.</p>
            <p className="small faint">You’ll hear here when someone asks you for an intro, when your requests move, and when karma comes back to you.</p>
          </div>
        )}
        <ul className="rows notif-list">
          {items.map((n) => (
            <li key={n.id}>
              <button type="button" className={`row notif ${n.read_at ? '' : 'is-unread'}`} onClick={() => open(n)}>
                <span className="notif-icon" aria-hidden="true"><Icon name={KIND_ICON[n.kind]} size={16} /></span>
                <span className="row-main">
                  <span className="notif-title">{!n.read_at && <span className="sr-only">Unread: </span>}{n.title}</span>
                  <span className="notif-body">{n.body}</span>
                </span>
                <span className="notif-meta">
                  <span className="small faint">{relDays(n.created_at)}</span>
                  {!n.read_at && <span className="unread-dot" aria-hidden="true" />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
