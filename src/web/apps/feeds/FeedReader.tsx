import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Feed, FeedItem, FeedKind } from '../../../shared/types';
import { api, errorText } from '../../api';
import { useApiMutation } from '../../hooks';
import { timeAgo } from '../../lib/dates';
import { ConfirmButton, Icon, type IconName, Panel } from '../../ui';

const COPY: Record<FeedKind, { title: string; icon: IconName; tag: string; path: string; placeholder: string; hint: string; empty: string; add: string }> = {
  rss: {
    title: 'Feeds',
    icon: 'rss',
    tag: 'RSS',
    path: '/feeds',
    placeholder: 'https://example.com/feed.xml',
    hint: 'Paste the address of an RSS or Atom feed.',
    empty: 'No feeds yet. Add one to start reading.',
    add: 'Subscribe',
  },
  changelog: {
    title: 'Changelogs',
    icon: 'log',
    tag: 'Releases',
    path: '/changelogs',
    placeholder: 'owner/repo',
    hint: 'A GitHub repository as owner/repo, or the address of any release feed.',
    empty: 'Nothing followed yet. Add a repository to see its releases.',
    add: 'Follow',
  },
};

const keys = (kind: FeedKind) => [['feeds', kind], ['feed-items', kind]];

export const useFeeds = (kind: FeedKind) =>
  useQuery({ queryKey: ['feeds', kind], queryFn: () => api<Feed[]>(`/feeds?kind=${kind}`), refetchInterval: 120_000 });
export const useFeedItems = (kind: FeedKind, feedId: string | null, unread: boolean, limit = 100) =>
  useQuery({
    queryKey: ['feed-items', kind, feedId, unread, limit],
    queryFn: () => api<FeedItem[]>(`/feed-items?kind=${kind}&limit=${limit}${feedId ? `&feedId=${feedId}` : ''}${unread ? '&unread=true' : ''}`),
    refetchInterval: 120_000,
  });
const useMarkRead = (kind: FeedKind) =>
  useApiMutation((body: { ids?: string[]; feedId?: string; kind?: FeedKind; read?: boolean }) => api('/feed-items/read', { body }), keys(kind));

function ItemRow({ item, kind, showSource }: { item: FeedItem; kind: FeedKind; showSource: boolean }) {
  const mark = useMarkRead(kind);
  const title = <span className="feed-title">{item.title}</span>;
  return (
    <article className={`feed-item ${item.read ? 'read' : ''}`}>
      <div className="grow col" style={{ gap: 4 }}>
        {item.url ? (
          <a href={item.url} target="_blank" rel="noopener noreferrer" onClick={() => !item.read && mark.mutate({ ids: [item.id] })}>
            {title}
          </a>
        ) : (
          title
        )}
        {item.summary && <p className="small dim feed-summary">{item.summary}</p>}
        <span className="mono small dim">
          {showSource ? `${item.feedTitle} · ` : ''}
          {timeAgo(item.publishedAt)}
        </span>
      </div>
      <button
        type="button"
        className="ibtn bare"
        aria-label={item.read ? `Mark unread: ${item.title}` : `Mark read: ${item.title}`}
        aria-pressed={item.read}
        onClick={() => mark.mutate({ ids: [item.id], read: !item.read })}
      >
        <span className={`unread-dot ${item.read ? 'off' : ''}`} />
      </button>
    </article>
  );
}

export function FeedReader({ kind }: { kind: FeedKind }) {
  const copy = COPY[kind];
  const feeds = useFeeds(kind);
  const [feedId, setFeedId] = useState<string | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const items = useFeedItems(kind, feedId, unreadOnly);
  const [url, setUrl] = useState('');
  const add = useApiMutation((u: string) => api<Feed>('/feeds', { body: { kind, url: u } }), keys(kind));
  const remove = useApiMutation((id: string) => api(`/feeds/${id}`, { method: 'DELETE' }), keys(kind));
  const refresh = useApiMutation(() => api(`/feeds/refresh?kind=${kind}`, { method: 'POST' }), keys(kind));
  const mark = useMarkRead(kind);

  const list = feeds.data ?? [];
  const current = list.find((f) => f.id === feedId) ?? null;
  const unreadTotal = list.reduce((n, f) => n + f.unread, 0);
  const error = feeds.error ?? items.error ?? add.error ?? remove.error ?? refresh.error;

  return (
    <div className="pads">
      <Panel title={copy.title} icon={copy.icon} tag={copy.tag}>
        <form
          className="col"
          style={{ gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) add.mutate(url, { onSuccess: () => setUrl('') });
          }}
        >
          <div className="row" style={{ gap: 6 }}>
            <input className="input" aria-label={copy.hint} placeholder={copy.placeholder} value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="btn primary" disabled={add.isPending || !url.trim()}>
              {add.isPending ? 'Adding…' : copy.add}
            </button>
          </div>
          <span className="small dim">{copy.hint}</span>
        </form>
        {error && <p className="error">{errorText(error)}</p>}
        {feeds.isSuccess && list.length === 0 ? (
          <p className="dim">{copy.empty}</p>
        ) : (
          <nav className="list" aria-label={`${copy.title} sources`}>
            <button type="button" className={`list-item ${feedId === null ? 'on' : ''}`} aria-pressed={feedId === null} onClick={() => setFeedId(null)}>
              <span className="grow" style={{ fontWeight: 500 }}>All</span>
              <span className="mono small">{unreadTotal}</span>
            </button>
            {list.map((f) => (
              <button key={f.id} type="button" className={`list-item ${f.id === feedId ? 'on' : ''}`} aria-pressed={f.id === feedId} onClick={() => setFeedId(f.id)}>
                <span className="grow col" style={{ gap: 2 }}>
                  <span className="ellipsis" style={{ fontWeight: 500 }}>{f.title}</span>
                  {f.lastError && <span className="small error ellipsis">Last fetch failed: {f.lastError}</span>}
                </span>
                <span className="mono small">{f.unread}</span>
              </button>
            ))}
          </nav>
        )}
      </Panel>

      <Panel
        title={current ? current.title : kind === 'rss' ? 'All items' : 'All releases'}
        tag={current?.lastFetchedAt ? `Fetched ${timeAgo(current.lastFetchedAt)}` : undefined}
        actions={
          <>
            <button type="button" className={`chip ${unreadOnly ? 'on' : ''}`} aria-pressed={unreadOnly} onClick={() => setUnreadOnly(!unreadOnly)}>
              Unread only
            </button>
            <button type="button" className="btn" disabled={mark.isPending || list.length === 0} onClick={() => mark.mutate(current ? { feedId: current.id } : { kind })}>
              Mark all read
            </button>
            <button type="button" className="btn" disabled={refresh.isPending || list.length === 0} onClick={() => refresh.mutate(undefined)}>
              {refresh.isPending ? 'Refreshing…' : 'Refresh'}
            </button>
          </>
        }
      >
        {current && (
          <div className="row between wrap small dim">
            <span className="mono ellipsis">{current.url}</span>
            <ConfirmButton label="Unfollow" confirm="Unfollow and delete its items?" onConfirm={() => remove.mutate(current.id, { onSuccess: () => setFeedId(null) })} />
          </div>
        )}
        <div className="feed-items">
          {(items.data ?? []).map((i) => (
            <ItemRow key={i.id} item={i} kind={kind} showSource={!current} />
          ))}
        </div>
        {items.isSuccess && items.data.length === 0 && <p className="dim">{list.length === 0 ? copy.empty : unreadOnly ? 'Nothing unread.' : 'No items yet.'}</p>}
      </Panel>
    </div>
  );
}

export const FeedsPage = () => <FeedReader kind="rss" />;
export const ChangelogsPage = () => <FeedReader kind="changelog" />;

function LatestWidget({ kind }: { kind: FeedKind }) {
  const copy = COPY[kind];
  const feeds = useFeeds(kind).data ?? [];
  const items = useFeedItems(kind, null, kind === 'rss', 6).data ?? [];
  return (
    <Panel
      title={copy.title}
      icon={copy.icon}
      tag={kind === 'rss' ? 'Unread' : 'Latest'}
      actions={
        <Link to={copy.path} className="chip">
          Open
        </Link>
      }
    >
      {feeds.length === 0 ? (
        <p className="dim">{copy.empty}</p>
      ) : items.length === 0 ? (
        <p className="dim">{kind === 'rss' ? 'All caught up.' : 'No releases yet.'}</p>
      ) : (
        <div className="feed-items">
          {items.map((i) => (
            <ItemRow key={i.id} item={{ ...i, summary: '' }} kind={kind} showSource />
          ))}
        </div>
      )}
    </Panel>
  );
}

export const FeedsWidget = () => <LatestWidget kind="rss" />;
export const ChangelogsWidget = () => <LatestWidget kind="changelog" />;
