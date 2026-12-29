import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { NotesDoc } from '../../../shared/types';
import { errorText } from '../../api';
import { Panel } from '../../ui';
import { useDraftStore, useNotes } from './hooks';
import { MarkdownEditor, syntaxError } from './MarkdownEditor';
import { NoteList } from './parts';

/** Shown in the list view while the markdown view holds text that couldn't be saved. */
function DraftNotice({ onFix }: { onFix: () => void }) {
  const drafts = useDraftStore();
  const [draft, setDraft] = useState(drafts.read);
  const problem = draft && syntaxError(draft.text);
  if (!problem) return null;
  return (
    <div className="note-undo small" role="status">
      <span className="grow">
        <span className="error">Your markdown edits aren't saved.</span> {problem.message}
      </span>
      <button type="button" className="btn" onClick={onFix}>
        Fix it
      </button>
      <button
        type="button"
        className="btn"
        onClick={() => {
          drafts.clear();
          setDraft(null);
        }}
      >
        Discard them
      </button>
    </div>
  );
}

export function NotesPage() {
  const notes = useNotes();
  const saved = useQueryClient().getQueryData<NotesDoc>(['notes']);
  const [params, setParams] = useSearchParams();
  const markdown = params.get('view') === 'markdown';
  const focus = params.get('note');
  const [q, setQ] = useState('');
  const show = (view: 'list' | 'markdown') => setParams(view === 'markdown' ? { view } : {}, { replace: true });

  return (
    <Panel
      title="Notes"
      icon="bulb"
      actions={
        <>
          {!markdown && <input className="input" style={{ width: 200 }} type="search" aria-label="Search notes" placeholder="Search notes…" value={q} onChange={(e) => {
            setQ(e.target.value);
            if (focus) setParams({}, { replace: true });
          }} />}
          <div className="segs" role="group" aria-label="View">
            <button type="button" className={`seg ${markdown ? '' : 'on'}`} aria-pressed={!markdown} onClick={() => show('list')}>
              List
            </button>
            <button type="button" className={`seg ${markdown ? 'on' : ''}`} aria-pressed={markdown} onClick={() => show('markdown')}>
              Markdown
            </button>
          </div>
        </>
      }
    >
      {!notes.loaded || !saved ? (
        notes.error && <p className="error">{errorText(notes.error)}</p>
      ) : markdown ? (
        <MarkdownEditor saved={saved} />
      ) : (
        <>
          <DraftNotice onFix={() => show('markdown')} />
          <NoteList
            topics={notes.topics}
            text={notes.text}
            search={focus ? '' : q}
            focus={focus}
            empty={<p className="dim">{q.trim() ? `Nothing matches “${q.trim()}”.` : 'No notes yet. Start with a topic.'}</p>}
          />
        </>
      )}
    </Panel>
  );
}

/** Overview: P1 notes, with the rest of each topic a click away. */
export function NotesWidget() {
  const notes = useNotes();
  return (
    <Panel
      title="Notes"
      icon="bulb"
      actions={
        <Link to="/notes" className="chip">
          All notes
        </Link>
      }
    >
      {notes.loaded ? (
        <NoteList topics={notes.topics} text={notes.text} p1Only empty={<p className="dim">{notes.topics.length ? 'No P1 notes right now.' : 'No notes yet. Start with a topic.'}</p>} />
      ) : (
        notes.error && <p className="error">{errorText(notes.error)}</p>
      )}
    </Panel>
  );
}
