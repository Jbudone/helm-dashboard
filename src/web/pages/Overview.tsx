import { useState } from 'react';
import type { OverviewItem } from '../../shared/types';
import { overviewLayout } from '../apps/registry';
import { useSaveSettings, useUser } from '../hooks';
import { Icon } from '../ui';

export function Overview() {
  const me = useUser();
  const save = useSaveSettings();
  const [editing, setEditing] = useState(false);
  const layout = overviewLayout(me.settings);

  const commit = (next: OverviewItem[]) =>
    save.mutate({ ...me.settings, overview: next.map(({ id, size, hidden }) => ({ id, size, hidden })) });
  const patch = (id: string, change: Partial<OverviewItem>) =>
    commit(layout.map((w) => (w.id === id ? { ...w, ...change } : w)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...layout];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    commit(next);
  };

  const shown = layout.filter((w) => editing || !w.hidden);

  return (
    <>
      <div className="row between wrap">
        <h1 className="sr-only">Overview</h1>
        <span className="tag">Overview · {me.displayName}</span>
        <div className="row" style={{ gap: 8 }}>
          {editing && me.settings.overview && (
            <button type="button" className="btn" onClick={() => save.mutate({ ...me.settings, overview: null })}>
              Reset layout
            </button>
          )}
          <button type="button" className={`chip ${editing ? 'on' : ''}`} aria-pressed={editing} onClick={() => setEditing(!editing)}>
            {editing ? 'Done' : 'Customize'}
          </button>
        </div>
      </div>

      <div className="widgets">
        {shown.map((w, i) => (
          <div key={w.id} className={`widget ${w.size}`} style={w.hidden ? { opacity: 0.45 } : undefined}>
            {editing && (
              <div className="widget-tools" role="group" aria-label={`Layout controls for ${w.def.title}`}>
                <span className="grow tag">{w.def.title}</span>
                <button type="button" className="ibtn" aria-label="Move earlier" disabled={i === 0} onClick={() => move(i, -1)}>
                  <Icon name="up" />
                </button>
                <button type="button" className="ibtn" aria-label="Move later" disabled={i === shown.length - 1} onClick={() => move(i, 1)}>
                  <Icon name="down" />
                </button>
                <button type="button" className="btn" onClick={() => patch(w.id, { size: w.size === 'full' ? 'half' : 'full' })}>
                  <Icon name="expand" size={16} />
                  {w.size === 'full' ? 'Make half width' : 'Make full width'}
                </button>
                <button type="button" className="btn" onClick={() => patch(w.id, { hidden: !w.hidden })}>
                  <Icon name={w.hidden ? 'eye' : 'eyeOff'} size={16} />
                  {w.hidden ? 'Show' : 'Hide'}
                </button>
              </div>
            )}
            {!(editing && w.hidden) && <w.def.Component />}
          </div>
        ))}
      </div>
      {shown.length === 0 && (
        <div className="empty">
          <p>Every widget is hidden. Choose Customize to bring some back.</p>
        </div>
      )}
    </>
  );
}
