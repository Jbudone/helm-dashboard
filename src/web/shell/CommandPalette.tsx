import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { enabledApps } from '../apps/registry';
import { PRIORITIES, allNotes, priorityName } from '../../shared/notes';
import { useNotes } from '../apps/notes/hooks';
import { usePads, useProjects, useTodos, useUser } from '../hooks';
import { Icon, type IconName, Modal } from '../ui';

interface Hit {
  key: string;
  label: string;
  hint: string;
  icon: IconName;
  to: string;
}

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const me = useUser();
  const navigate = useNavigate();
  const projects = useProjects().data ?? [];
  const todos = useTodos().data ?? [];
  const pads = usePads().data ?? [];
  const notes = useNotes().topics;
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);

  const hits = useMemo(() => {
    const all: Hit[] = [
      { key: 'home', label: 'Overview', hint: 'Go to', icon: 'home', to: '/' },
      ...enabledApps(me.settings).map((a): Hit => ({ key: `app-${a.id}`, label: a.name, hint: 'Go to', icon: a.icon, to: a.path })),
      { key: 'settings', label: 'Settings', hint: 'Go to', icon: 'settings', to: '/settings' },
      ...projects.map((p): Hit => ({ key: `p-${p.id}`, label: p.name, hint: 'Project', icon: 'tasks', to: `/todos?project=${p.id}` })),
      ...pads.map((p): Hit => ({ key: `pad-${p.id}`, label: p.title, hint: 'Pad', icon: 'pad', to: `/pads/${p.id}` })),
      ...allNotes(notes)
        .sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority))
        .map((n): Hit => ({ key: `n-${n.id}`, label: n.title, hint: `${n.topic} · ${priorityName(n.priority)}`, icon: 'bulb', to: `/notes?note=${n.id}` })),
      ...todos
        .filter((t) => !t.done)
        .map((t): Hit => ({ key: `t-${t.id}`, label: t.title, hint: 'Task', icon: 'tasks', to: `/todos?project=${t.projectId}` })),
    ];
    const needle = q.trim().toLowerCase();
    return (needle ? all.filter((h) => h.label.toLowerCase().includes(needle)) : all).slice(0, 30);
  }, [q, me.settings, projects, todos, pads, notes]);

  const go = (h: Hit | undefined) => {
    if (!h) return;
    navigate(h.to);
    onClose();
  };

  return (
    <Modal title="Jump to" onClose={onClose} className="palette">
      <label>
        <span className="sr-only">Jump to a task, project, pad, note or app</span>
        <input
          className="input palette-input"
          autoFocus
          placeholder="Jump to a task, project, pad, note or app…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setCursor(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setCursor((c) => Math.min(c + 1, hits.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setCursor((c) => Math.max(c - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              go(hits[cursor]);
            }
          }}
        />
      </label>
      <div className="palette-list list">
        {hits.map((h, i) => (
          <button key={h.key} type="button" className={`list-item ${i === cursor ? 'on' : ''}`} onMouseEnter={() => setCursor(i)} onClick={() => go(h)}>
            <Icon name={h.icon} />
            <span className="grow ellipsis">{h.label}</span>
            <span className="tag" style={{ color: 'inherit', opacity: 0.7 }}>{h.hint}</span>
          </button>
        ))}
        {hits.length === 0 && <p className="dim" style={{ padding: 12 }}>Nothing matches “{q}”.</p>}
      </div>
    </Modal>
  );
}
