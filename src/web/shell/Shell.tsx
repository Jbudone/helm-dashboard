import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { enabledApps } from '../apps/registry';
import { useUser } from '../hooks';
import { headerDate } from '../lib/dates';
import { Icon, Logo } from '../ui';
import { CommandPalette } from './CommandPalette';

function SyncState() {
  const qc = useQueryClient();
  const fetching = useIsFetching();
  const [, tick] = useState(0);
  useEffect(() => qc.getQueryCache().subscribe(() => tick((n) => n + 1)), [qc]);
  const failing = qc.getQueryCache().getAll().some((q) => q.state.status === 'error' || q.state.fetchFailureCount > 0);
  return (
    <span className="tag row" style={{ gap: 8 }} role="status">
      <span className={`pulse ${failing ? 'off' : ''}`} />
      {failing ? 'Offline' : fetching ? 'Syncing' : 'Synced'}
    </span>
  );
}

export function Shell() {
  const me = useUser();
  const apps = enabledApps(me.settings);
  const [palette, setPalette] = useState(false);
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Inside the terminal every key belongs to the remote program.
      if (e.target instanceof Element && e.target.closest('.xterm')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const item = ({ isActive }: { isActive: boolean }) => `nav-item ${isActive ? 'on' : ''}`;

  return (
    <div className="app">
      <aside className="side">
        <Link to="/" className="brand" aria-label="Helm home">
          <Logo />
          <span className="col" style={{ gap: 2 }}>
            <span className="brand-name">HELM</span>
            <span className="tag" style={{ fontSize: 10 }}>Personal ops · {headerDate()}</span>
          </span>
        </Link>
        <nav className="nav" aria-label="Apps">
          <NavLink to="/" end className={item}>
            <Icon name="home" />
            Overview
          </NavLink>
          {apps.map((a) => (
            <NavLink key={a.id} to={a.path} className={item}>
              <Icon name={a.icon} />
              {a.name}
              {a.planned && <span className="soon">soon</span>}
            </NavLink>
          ))}
          <NavLink to="/settings" className={item}>
            <Icon name="settings" />
            Settings
          </NavLink>
        </nav>
      </aside>

      <main className="main">
        <div className="main-inner">
          <header className="topbar">
            <button type="button" className="search" onClick={() => setPalette(true)}>
              <Icon name="search" size={16} />
              <span className="grow ellipsis">Jump to a task, project, pad, note or app…</span>
              <span className="kbd">{isMac ? '⌘K' : 'Ctrl K'}</span>
            </button>
            <div className="row" style={{ marginLeft: 'auto' }}>
              <SyncState />
              <Link to="/settings" className="avatar" aria-label={`Account: ${me.displayName}`}>
                {me.displayName.slice(0, 1).toUpperCase()}
              </Link>
            </div>
          </header>
          <Outlet />
        </div>
      </main>

      {palette && <CommandPalette onClose={() => setPalette(false)} />}
    </div>
  );
}
