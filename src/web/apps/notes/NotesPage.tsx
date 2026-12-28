import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Note } from '../../../shared/types';
import { errorText } from '../../api';
import { Panel } from '../../ui';
import { useNotes } from './hooks';
import { AddNote, NoteGroup, NoteRow, ReviewList, topicsOf } from './parts';

const CLOSED = 'helm.notes.closed';

/** Which topics the user folded away, remembered on this device. */
function useClosedTopics() {
  const [closed, setClosed] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CLOSED) ?? '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const save = (next: string[]) => {
    localStorage.setItem(CLOSED, JSON.stringify(next));
    setClosed(next);
  };
  return [closed, save] as const;
}

export function NotesPage() {
  const query = useNotes();
  const notes = query.data ?? [];
  const [params, setParams] = useSearchParams();
  const focus = params.get('note');
  const [q, setQ] = useState('');
  const [view, setView] = useState<'topic' | 'recent'>('topic');
  const [closed, setClosed] = useClosedTopics();
  const [showRetired, setShowRetired] = useState(false);

  // Arriving from the jump menu: make sure a filter doesn't hide the note.
  useEffect(() => {
    if (focus) setQ('');
  }, [focus]);

  const needle = q.trim().toLowerCase();
  const matches = (n: Note) => !needle || `${n.title}\n${n.topic}\n${n.body}`.toLowerCase().includes(needle);
  const active = notes.filter((n) => !n.retiredAt && matches(n));
  const retired = notes.filter((n) => n.retiredAt && matches(n)).sort((a, b) => b.retiredAt! - a.retiredAt!);
  const topics = topicsOf(active);
  const hasFocus = (list: Note[]) => list.some((n) => n.id === focus);
  const clearFocus = () => focus && setParams({}, { replace: true });
  const row = (n: Note, showTopic: boolean) => <NoteRow key={n.id} note={n} showTopic={showTopic} focused={n.id === focus} />;
  const retiredOpen = showRetired || !!needle || hasFocus(retired);

  return (
    <>
      <Panel title="Review today" icon="bulb">
        <AddNote />
        {query.error ? <p className="error">{errorText(query.error)}</p> : query.data && <ReviewList notes={notes} />}
      </Panel>

      <Panel
        title="All notes"
        icon="log"
        actions={
          <>
            <input className="input" style={{ width: 200 }} type="search" aria-label="Search notes" placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="segs" role="group" aria-label="Arrange notes">
              <button type="button" className={`seg ${view === 'topic' ? 'on' : ''}`} aria-pressed={view === 'topic'} onClick={() => setView('topic')}>
                Topics
              </button>
              <button type="button" className={`seg ${view === 'recent' ? 'on' : ''}`} aria-pressed={view === 'recent'} onClick={() => setView('recent')}>
                Recent
              </button>
            </div>
            {view === 'topic' && topics.length > 1 && !needle && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  clearFocus();
                  setClosed(topics.every((t) => closed.includes(t)) ? [] : topics);
                }}
              >
                {topics.every((t) => closed.includes(t)) ? 'Expand all' : 'Collapse all'}
              </button>
            )}
          </>
        }
      >
        {query.data && active.length === 0 && (
          <p className="dim">{needle ? (retired.length ? 'Only retired notes match.' : `Nothing matches “${q}”.`) : 'No active notes. Add one above.'}</p>
        )}
        {view === 'recent' ? (
          <div className="notes">{active.map((n) => row(n, true))}</div>
        ) : (
          topics.map((t) => {
            const list = active.filter((n) => n.topic === t);
            const open = !!needle || hasFocus(list) || !closed.includes(t);
            return (
              <NoteGroup
                key={t}
                title={t}
                count={list.length}
                open={open}
                onToggle={() => {
                  clearFocus();
                  setClosed(open ? [...closed.filter((c) => c !== t), t] : closed.filter((c) => c !== t));
                }}
              >
                {/* Pinned first, then newest. */}
                {[...list].sort((a, b) => Number(b.pinned) - Number(a.pinned)).map((n) => row(n, false))}
              </NoteGroup>
            );
          })
        )}
        {retired.length > 0 && (
          <NoteGroup
            title="Retired"
            count={retired.length}
            open={retiredOpen}
            onToggle={() => {
              clearFocus();
              setShowRetired(!retiredOpen);
            }}
          >
            {retired.map((n) => row(n, true))}
          </NoteGroup>
        )}
      </Panel>
    </>
  );
}

/** Overview: jot something down and review today's few notes. */
export function NotesWidget() {
  const query = useNotes();
  return (
    <Panel
      title="Notes to review"
      icon="bulb"
      actions={
        <Link to="/notes" className="chip">
          Open notes
        </Link>
      }
    >
      <AddNote />
      {query.error ? <p className="error">{errorText(query.error)}</p> : query.data && <ReviewList notes={query.data} />}
    </Panel>
  );
}
