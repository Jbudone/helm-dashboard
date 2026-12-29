import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PRIORITIES, allNotes, priorityName } from '../../../shared/notes';
import type { Note, NotesDoc } from '../../../shared/types';
import { errorText } from '../../api';
import { Icon, Panel } from '../../ui';
import { useDraftStore, useEditNotes, useNotes } from './hooks';
import { MarkdownEditor, type Spot } from './MarkdownEditor';
import { NoteList } from './parts';

/** The notes box: a list that turns into the markdown behind it. Shows the first `levels` priorities at first. */
function NotesPanel({ page, levels }: { page?: boolean; levels: number }) {
  const { loaded, saving, error, text, topics } = useNotes();
  const saved = useQueryClient().getQueryData<NotesDoc>(['notes']);
  const edits = useEditNotes(text);
  const drafts = useDraftStore();
  const [params, setParams] = useSearchParams();
  const focus = page ? params.get('note') : null;
  // Markdown that couldn't be saved last time comes back first, without taking the focus.
  const [markdown, setMarkdown] = useState<{ spot: Spot | null; focus: boolean } | null>(() => (drafts.read() ? { spot: null, focus: false } : null));
  const [shownLevels, setShownLevels] = useState(levels);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');

  const all = allNotes(topics);
  const needle = focus ? '' : q.trim().toLowerCase();
  const at = (level: number) => all.filter((n) => n.priority === PRIORITIES[level]);
  const focusLevel = PRIORITIES.indexOf(all.find((n) => n.id === focus)?.priority ?? 1);
  const count = Math.max(shownLevels, focusLevel + 1);
  const matches = (n: Note) => `${n.title}\n${n.topic}\n${n.body}`.toLowerCase().includes(needle);
  const notes = PRIORITIES.flatMap((_, level) => (needle ? at(level).filter(matches) : level < count ? at(level) : []));
  const next = PRIORITIES.findIndex((_, level) => level >= count && at(level).length > 0);
  // Edits on their way must land first, or the markdown would start out of date.
  const editing = markdown && !saving;

  return (
    <Panel
      title="Notes"
      icon="bulb"
      actions={
        <>
          {page ? (
            <input
              className="input"
              style={{ width: 200 }}
              type="search"
              aria-label="Search notes"
              placeholder="Search notes…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                if (focus) setParams({}, { replace: true });
              }}
            />
          ) : (
            <Link to="/notes" className="chip">
              Open
            </Link>
          )}
          <button type="button" className="ibtn" aria-label="New note" disabled={!loaded || !!editing} onClick={() => setAdding(true)}>
            <Icon name="plus" />
          </button>
        </>
      }
    >
      {!loaded || !saved ? (
        error ? <p className="error">{errorText(error)}</p> : <div className="pad-inline notes-box" />
      ) : editing ? (
        <MarkdownEditor saved={saved} spot={markdown.spot} focus={markdown.focus} onLeave={() => setMarkdown(null)} />
      ) : (
        <>
          <NoteList
            topics={topics}
            notes={notes}
            run={edits.run}
            focus={focus}
            adding={adding}
            onAdded={() => setAdding(false)}
            onMarkdown={(spot) => {
              setAdding(false);
              setMarkdown({ spot, focus: true });
            }}
            empty={needle ? `Nothing matches “${q.trim()}”.` : all.length ? 'No P1 notes right now.' : 'Empty. Click to start writing…'}
          />
          <div className="row between wrap small dim">
            <span className="row grow" style={{ gap: 8, minWidth: 0 }} role="status">
              {edits.error != null ? (
                <span className="error">{errorText(edits.error)}</span>
              ) : (
                edits.undo && (
                  <>
                    <span className="ellipsis">{edits.undo.label}</span>
                    <button type="button" className="note-link" onClick={edits.undo.run}>
                      Undo
                    </button>
                  </>
                )
              )}
            </span>
            {!needle && next > 0 && (
              <button type="button" className="note-link" onClick={() => setShownLevels(next + 1)}>
                Show {priorityName(PRIORITIES[next]!)} ({at(next).length})
              </button>
            )}
            {!needle && shownLevels > levels && (
              <button type="button" className="note-link" onClick={() => setShownLevels(levels)}>
                Show less
              </button>
            )}
            <button type="button" className="note-link" onClick={() => setMarkdown({ spot: null, focus: true })}>
              Markdown
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}

/** Everything but retired notes, with search. */
export const NotesPage = () => <NotesPanel page levels={4} />;

/** Overview: P1 notes, with the rest a click away. */
export const NotesWidget = () => <NotesPanel levels={1} />;
