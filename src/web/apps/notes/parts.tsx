import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { PRIORITIES, addNote, allNotes, editNote, noteId, notesAt, removeNote, renameTopic, type Topic } from '../../../shared/notes';
import type { Note, Priority } from '../../../shared/types';
import { errorText } from '../../api';
import { ConfirmButton, Icon } from '../../ui';
import { Markdown } from '../scratchpad/PadsPage';
import { today, useEditNotes, type RunEdit } from './hooks';

const AUTOSAVE_MS = 800;
const day = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** An input that saves on Enter or when you leave it. Esc puts the old text back. */
function SaveInput(props: { label: string; value: string; className: string; list?: string; autoFocus?: boolean; onSave: (v: string) => boolean | void; onDone?: () => void }) {
  const [value, setValue] = useState(props.value);
  const cancelled = useRef(false);
  useEffect(() => setValue(props.value), [props.value]);
  return (
    <input
      className={props.className}
      aria-label={props.label}
      list={props.list}
      autoFocus={props.autoFocus}
      maxLength={300}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault();
        cancelled.current = e.key === 'Escape';
        e.currentTarget.blur();
      }}
      onBlur={() => {
        const next = value.trim();
        if (cancelled.current || !next || next === props.value) setValue(props.value);
        else if (props.onSave(next) === false) setValue(props.value);
        cancelled.current = false;
        props.onDone?.();
      }}
    />
  );
}

/** Rendered description; click it to edit. Saves while you type. */
function Description({ note, run }: { note: Note; run: RunEdit }) {
  const [draft, setDraft] = useState<string | null>(null);
  const latest = useRef({ draft, note, run });
  latest.current = { draft, note, run };

  const flush = () => {
    const { draft, note, run } = latest.current;
    if (draft !== null && draft.trimEnd() !== note.body) run((text) => editNote(text, note.id, { body: draft }, today()));
  };
  useEffect(() => {
    if (draft === null) return;
    const t = setTimeout(flush, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [draft]);
  useEffect(() => () => flush(), []);

  if (draft === null) {
    return (
      <div
        className="note-desc"
        role="button"
        tabIndex={0}
        aria-label={note.body ? 'Edit description' : 'Add a description'}
        onClick={(e) => !(e.target as HTMLElement).closest('a') && !getSelection()?.toString() && setDraft(note.body)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.target !== e.currentTarget) return;
          e.preventDefault();
          setDraft(note.body);
        }}
      >
        {note.body ? <Markdown source={note.body} /> : <span className="dim">Add a description…</span>}
      </div>
    );
  }
  return (
    <textarea
      className="textarea note-desc-edit"
      aria-label="Description (markdown)"
      placeholder="Description, in markdown…"
      autoFocus
      rows={3}
      maxLength={20000}
      value={draft}
      onFocus={(e) => e.currentTarget.setSelectionRange(draft.length, draft.length)}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
      onBlur={() => {
        flush();
        setDraft(null);
      }}
    />
  );
}

interface RowProps {
  note: Note;
  open: boolean;
  onToggle: () => void;
  /** Tells the list a note's id is about to change, so it stays open. */
  onRename: (from: string, to: string) => void;
  run: RunEdit;
  topicsId: string;
  focused: boolean;
}

function NoteRow({ note, open, onToggle, onRename, run, topicsId, focused }: RowProps) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'center' });
  }, [focused]);

  const setPriority = (priority: Priority) => {
    if (priority !== note.priority) run((text) => editNote(text, note.id, { priority }, today()), `Moved “${note.title}” to P${priority}`);
  };
  const rename = (patch: { title?: string; topic?: string }) => {
    const ok = run((text) => editNote(text, note.id, patch, today()));
    if (ok) onRename(note.id, noteId(patch.topic ?? note.topic, patch.title ?? note.title));
    return ok;
  };
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !/^[123]$/.test(e.key)) return;
    e.preventDefault();
    setPriority(Number(e.key) as Priority);
  };

  return (
    <li ref={ref} className={`note p${note.priority}`}>
      <div className="note-line">
        {open ? (
          <>
            <button type="button" className="note-bullet" aria-expanded aria-label={`Close ${note.title}`} onClick={onToggle}>
              •
            </button>
            <SaveInput className="note-title-edit" label="Note" value={note.title} onSave={(title) => rename({ title })} />
          </>
        ) : (
          <button type="button" className="note-head" aria-expanded={false} title="Click to open. Press 1, 2 or 3 to set the priority." onClick={onToggle} onKeyDown={keys}>
            <span className="note-bullet" aria-hidden="true">
              •
            </span>
            <span className="note-title">
              {note.title}
              {note.body && <span className="faint" title="Has a description"> …</span>}
            </span>
          </button>
        )}
        {note.priority > 1 && (
          <button type="button" className="ibtn bare note-move" aria-label={`Raise ${note.title} to P${note.priority - 1}`} title={`Raise to P${note.priority - 1}`} onClick={() => setPriority((note.priority - 1) as Priority)}>
            <Icon name="up" size={15} />
          </button>
        )}
        {note.priority < 3 && (
          <button type="button" className="ibtn bare note-move" aria-label={`Retire ${note.title} to P${note.priority + 1}`} title={`Retire to P${note.priority + 1}`} onClick={() => setPriority((note.priority + 1) as Priority)}>
            <Icon name="down" size={15} />
          </button>
        )}
      </div>
      {open && (
        <div className="note-body">
          <Description note={note} run={run} />
          <div className="row wrap" style={{ gap: 8 }}>
            <div className="segs" role="group" aria-label="Priority">
              {PRIORITIES.map((p) => (
                <button key={p} type="button" className={`seg ${p === note.priority ? 'on' : ''}`} aria-pressed={p === note.priority} onClick={() => setPriority(p)}>
                  P{p}
                </button>
              ))}
            </div>
            <SaveInput className="input note-topic-edit" label="Topic" list={topicsId} value={note.topic} onSave={(topic) => rename({ topic })} />
            <span className="grow" />
            <ConfirmButton label="Delete" confirm="Really delete?" onConfirm={() => run((text) => removeNote(text, note.id), `Deleted “${note.title}”`)} />
          </div>
          <p className="dim small">
            {[note.created && `Created ${day(note.created)}`, ...note.history.map((h) => `P${h.priority} since ${day(h.date)}`)].filter(Boolean).join(' · ')}
          </p>
        </div>
      )}
    </li>
  );
}

/** Type, Enter, repeat. Esc or leaving it empty closes it. */
function AddNote({ topic, run, onClose }: { topic: string; run: RunEdit; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const add = () => {
    if (!title.trim()) return true;
    const ok = run((text) => addNote(text, { title, topic }, today()));
    if (ok) setTitle('');
    return ok;
  };
  return (
    <form
      className="note-line note-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) add();
        else onClose();
      }}
    >
      <span className="note-bullet" aria-hidden="true">
        •
      </span>
      <input
        className="note-title-edit"
        aria-label={`New note in ${topic}`}
        placeholder="New note, then Enter"
        autoFocus
        maxLength={300}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}
        onBlur={() => add() && onClose()}
      />
    </form>
  );
}

function NewTopic({ topicsId, onName }: { topicsId: string; onName: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const close = () => {
    setOpen(false);
    setName('');
  };
  if (!open) {
    return (
      <button type="button" className="btn ghost note-new-topic" onClick={() => setOpen(true)}>
        <Icon name="plus" size={15} />
        New topic
      </button>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onName(name.trim());
        close();
      }}
    >
      <input
        className="input"
        aria-label="Topic name"
        placeholder="Topic name, then Enter"
        list={topicsId}
        autoFocus
        maxLength={60}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && close()}
        onBlur={() => !name.trim() && close()}
      />
    </form>
  );
}

const toggled = (set: Set<string>, key: string) => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

/**
 * Notes by topic: P1 always, P2 when the topic is open, P3 behind one more click.
 * `p1Only` leaves out topics without a P1 note; `search` shows every match instead.
 */
export function NoteList(props: { topics: Topic[]; text: string; p1Only?: boolean; search?: string; focus?: string | null; empty: ReactNode }) {
  const { topics, focus } = props;
  const { run, error, undo } = useEditNotes(props.text);
  const topicsId = useId();
  const focused = focus ? allNotes(topics).find((n) => n.id === focus) : undefined;
  const [openTopics, setOpenTopics] = useState(() => new Set<string>());
  const [lowest, setLowest] = useState(() => new Set<string>()); // topics also showing P3
  const [openNotes, setOpenNotes] = useState(() => new Set<string>());
  const [adding, setAdding] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const keys = useRef(new Map<string, string>()); // a renamed note keeps its first id as React key
  const keyOf = (id: string) => keys.current.get(id) ?? id;
  const topicKey = (name: string) => name.toLowerCase();

  // Arriving from the jump menu: open the way to the note.
  useEffect(() => {
    if (!focused) return;
    const key = topicKey(focused.topic);
    if (focused.priority > 1) setOpenTopics((s) => new Set(s).add(key));
    if (focused.priority > 2) setLowest((s) => new Set(s).add(key));
    setOpenNotes((s) => new Set(s).add(keyOf(focused.id)));
  }, [focused?.id]);

  const needle = props.search?.trim().toLowerCase() ?? '';
  const matches = (n: Note) => !needle || `${n.title}\n${n.topic}\n${n.body}`.toLowerCase().includes(needle);
  const isAdding = (name: string) => adding !== null && topicKey(adding) === topicKey(name);
  const shown = topics.filter((t) => (needle ? allNotes([t]).some(matches) : !props.p1Only || notesAt(t, 1).length > 0 || isAdding(t.name)));
  const ghost = adding !== null && !topics.some((t) => isAdding(t.name));

  const rows = (list: Note[]) =>
    list.length > 0 && (
      <ul className="notes">
        {list.map((n) => (
          <NoteRow
            key={keyOf(n.id)}
            note={n}
            open={openNotes.has(keyOf(n.id))}
            onToggle={() => setOpenNotes(toggled(openNotes, keyOf(n.id)))}
            onRename={(from, to) => from !== to && keys.current.set(to, keyOf(from))}
            run={run}
            topicsId={topicsId}
            focused={n.id === focused?.id}
          />
        ))}
      </ul>
    );

  return (
    <div className="note-topics">
      <datalist id={topicsId}>
        {topics.map((t) => (
          <option key={t.name} value={t.name} />
        ))}
      </datalist>
      {error != null && (
        <p className="error" role="alert">
          {errorText(error)}
        </p>
      )}
      {undo && (
        <div className="note-undo small" role="status">
          <span className="ellipsis">{undo.label}</span>
          <button type="button" className="btn" onClick={undo.run}>
            Undo
          </button>
        </div>
      )}
      {shown.length === 0 && !ghost && props.empty}
      {shown.map((t) => {
        const key = topicKey(t.name);
        const [p1, p2, p3] = PRIORITIES.map((p) => notesAt(t, p).filter(matches)) as [Note[], Note[], Note[]];
        const more = p2.length + p3.length;
        const open = !!needle || openTopics.has(key);
        const all = !!needle || lowest.has(key);
        return (
          <section key={key} aria-label={t.name}>
            <div className="note-topic-line">
              {renaming === key ? (
                <SaveInput className="input" label="Topic name" autoFocus value={t.name} onSave={(name) => run((text) => renameTopic(text, t.name, name))} onDone={() => setRenaming(null)} />
              ) : (
                <h3 className="grow">
                  <button type="button" className="note-topic" aria-expanded={open} onClick={() => setOpenTopics(toggled(openTopics, key))} onDoubleClick={() => setRenaming(key)} title="Click for lower priorities, double-click to rename">
                    <span className="ellipsis">{t.name}</span>
                    {!needle && more > 0 && !open && <span className="mono small dim">+{more}</span>}
                    <span className="note-chevron">
                      <Icon name="chevron" size={14} />
                    </span>
                  </button>
                </h3>
              )}
              <button type="button" className="ibtn bare" aria-label={`Add a note to ${t.name}`} onClick={() => setAdding(t.name)}>
                <Icon name="plus" size={16} />
              </button>
            </div>
            {isAdding(t.name) && <AddNote topic={t.name} run={run} onClose={() => setAdding(null)} />}
            {rows(p1)}
            {open && p2.length > 0 && <p className="note-level">P2</p>}
            {open && rows(p2)}
            {open && !more && <p className="dim small note-level-empty">Nothing at a lower priority.</p>}
            {open && p3.length > 0 && !needle && (
              <button type="button" className="note-more" aria-expanded={all} onClick={() => setLowest(toggled(lowest, key))}>
                {all ? 'Hide P3' : `Show ${p3.length} more`}
              </button>
            )}
            {open && all && needle && p3.length > 0 && <p className="note-level">P3</p>}
            {open && all && rows(p3)}
          </section>
        );
      })}
      {ghost && (
        <section aria-label={adding}>
          <div className="note-topic-line">
            <h3 className="note-topic">{adding}</h3>
          </div>
          <AddNote topic={adding} run={run} onClose={() => setAdding(null)} />
        </section>
      )}
      {!needle && <NewTopic topicsId={topicsId} onName={setAdding} />}
    </div>
  );
}
