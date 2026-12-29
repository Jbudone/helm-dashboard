import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { PRIORITIES, addNote, allNotes, editNote, noteId, priorityName, type Topic } from '../../../shared/notes';
import type { Note, Priority } from '../../../shared/types';
import { Markdown } from '../scratchpad/PadsPage';
import type { Spot } from './MarkdownEditor';
import { today, type RunEdit } from './hooks';

const AUTOSAVE_MS = 800;
const LAST_TOPIC = 'helm.notes.topic';
const day = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** Text that acts as a button but still wraps like text. */
function Clickable(props: { className: string; label?: string; title?: string; expanded?: boolean; onUse: (e?: MouseEvent) => void; children: ReactNode }) {
  return (
    <span
      role="button"
      tabIndex={0}
      className={`note-part ${props.className}`}
      aria-label={props.label}
      aria-expanded={props.expanded}
      title={props.title}
      onClick={(e) => !getSelection()?.toString() && props.onUse(e)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        props.onUse();
      }}
    >
      {props.children}
    </span>
  );
}

/** Where in the clicked text the pointer was, so editing starts there. */
function clickedOffset(e?: MouseEvent): number | null {
  if (!e) return null;
  if (document.caretPositionFromPoint) return document.caretPositionFromPoint(e.clientX, e.clientY)?.offset ?? null;
  return document.caretRangeFromPoint?.(e.clientX, e.clientY)?.startOffset ?? null;
}

/** Text that turns into a field in place. Enter or leaving saves, Esc doesn't. */
function EditableText(props: { className: string; label: string; value: string; max: number; list?: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const caret = useRef<number | null>(null);
  const cancelled = useRef(false);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const editing = draft !== null;

  useLayoutEffect(() => {
    if (!editing) return;
    const at = caret.current ?? ref.current!.value.length;
    ref.current!.focus({ preventScroll: true });
    ref.current!.setSelectionRange(at, at);
  }, [editing]);

  if (!editing) {
    return (
      <Clickable
        className={props.className}
        label={`${props.label}: ${props.value}. Edit`}
        onUse={(e) => {
          caret.current = clickedOffset(e);
          setDraft(props.value);
        }}
      >
        {props.value}
      </Clickable>
    );
  }
  const field = {
    ref,
    className: `note-field ${props.className}`,
    'aria-label': props.label,
    maxLength: props.max,
    value: draft,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      cancelled.current = e.key === 'Escape';
      e.currentTarget.blur();
    },
    onBlur: () => {
      const next = draft.trim();
      if (!cancelled.current && next && next !== props.value) props.onSave(next);
      cancelled.current = false;
      setDraft(null);
    },
  };
  // Only an input can suggest topics; only a textarea can wrap a long note.
  return props.list ? <input {...field} list={props.list} /> : <textarea {...field} rows={1} />;
}

/** Rendered description; click it to edit. Saves while you type. */
function Description({ note, run, onEmpty }: { note: Note; run: RunEdit; onEmpty: () => void }) {
  const [draft, setDraft] = useState<string | null>(note.body ? null : '');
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
        aria-label="Edit description"
        onClick={(e) => !(e.target as HTMLElement).closest('a') && !getSelection()?.toString() && setDraft(note.body)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.target !== e.currentTarget) return;
          e.preventDefault();
          setDraft(note.body);
        }}
      >
        <Markdown source={note.body} />
      </div>
    );
  }
  return (
    <textarea
      className="note-field note-desc-edit"
      aria-label="Description (markdown)"
      placeholder="Description, in markdown…"
      autoFocus
      rows={2}
      maxLength={20000}
      value={draft}
      onFocus={(e) => e.currentTarget.setSelectionRange(draft.length, draft.length)}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
      onBlur={() => {
        flush();
        setDraft(null);
        if (!draft.trim()) onEmpty();
      }}
    />
  );
}

/** "[P1]", which opens into the choice of priorities. */
function PriorityPicker({ note, onPick }: { note: Note; onPick: (p: Priority) => void }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Clickable className="note-priority" label={`Priority: ${priorityName(note.priority)}. Change`} expanded={false} onUse={() => setOpen(true)}>
        [{priorityName(note.priority)}]
      </Clickable>
    );
  }
  return (
    <span
      className="note-drawer"
      role="group"
      aria-label={`Priority of ${note.title}`}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
    >
      {PRIORITIES.map((p) => (
        <button
          key={p}
          type="button"
          autoFocus={p === note.priority}
          className={p === note.priority ? 'on' : ''}
          aria-pressed={p === note.priority}
          onClick={() => {
            setOpen(false);
            if (p !== note.priority) onPick(p);
          }}
        >
          {p === 'retired' ? (note.priority === p ? 'retired' : 'retire') : priorityName(p)}
        </button>
      ))}
    </span>
  );
}

interface RowProps {
  note: Note;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Tells the list a note's id is about to change, so it stays open. */
  onRename: (from: string, to: string) => void;
  run: RunEdit;
  topicsId: string;
  focused: boolean;
}

/** • (topic) note … [P1] — every part of it edits in place. */
function NoteRow({ note, open, setOpen, onRename, run, topicsId, focused }: RowProps) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'center' });
  }, [focused]);

  const change = (patch: { title?: string; topic?: string }) => {
    if (run((text) => editNote(text, note.id, patch, today()))) onRename(note.id, noteId(patch.topic ?? note.topic, patch.title ?? note.title));
  };
  const setPriority = (priority: Priority) =>
    run((text) => editNote(text, note.id, { priority }, today()), priority === 'retired' ? `Retired “${note.title}”` : `Moved “${note.title}” to ${priorityName(priority)}`);

  return (
    <li ref={ref} className={`note at-${note.priority} ${focused ? 'focused' : ''}`} data-note={note.id}>
      <span className="note-topic">
        (
        <EditableText className="" label="Topic" value={note.topic} max={60} list={topicsId} onSave={(topic) => change({ topic })} />)
      </span>{' '}
      <EditableText className="note-title" label="Note" value={note.title} max={300} onSave={(title) => change({ title })} />{' '}
      <Clickable
        className={`note-dots ${note.body ? '' : 'on-hover'}`}
        label={note.body ? `Description of ${note.title}` : `Add a description to ${note.title}`}
        title={note.body ? undefined : 'Add a description'}
        expanded={open}
        onUse={() => setOpen(!open)}
      >
        …
      </Clickable>{' '}
      <PriorityPicker note={note} onPick={setPriority} />
      {open && (
        <div className="note-body">
          <Description note={note} run={run} onEmpty={() => setOpen(false)} />
          <p className="dim small">
            {[note.created && `Created ${day(note.created)}`, ...note.history.map((h) => `${priorityName(h.priority)} since ${day(h.date)}`)].filter(Boolean).join(' · ')}
          </p>
        </div>
      )}
    </li>
  );
}

/** Type, Enter, repeat. The topic sticks. Esc or leaving it empty closes it. */
function AddNote({ topicsId, run, onClose }: { topicsId: string; run: RunEdit; onClose: () => void }) {
  const [topic, setTopic] = useState(() => localStorage.getItem(LAST_TOPIC) ?? '');
  const [title, setTitle] = useState('');
  const add = () => {
    if (!title.trim()) return true;
    if (!run((text) => addNote(text, { title, topic }, today()))) return false;
    localStorage.setItem(LAST_TOPIC, topic.trim());
    setTitle('');
    return true;
  };
  return (
    <form
      className="note-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) add();
        else onClose();
      }}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && document.hasFocus() && add() && onClose()}
    >
      <input className="note-field note-topic" aria-label="Topic of the new note" placeholder="General" list={topicsId} maxLength={60} value={topic} onChange={(e) => setTopic(e.target.value)} />
      <input className="note-field note-title" aria-label="New note" placeholder="New note, then Enter" autoFocus maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} />
      <button className="sr-only" tabIndex={-1}>
        Add
      </button>
    </form>
  );
}

interface ListProps {
  topics: Topic[];
  notes: Note[];
  run: RunEdit;
  focus: string | null;
  adding: boolean;
  onAdded: () => void;
  onMarkdown: (spot: Spot | null) => void;
  empty: string;
}

/** The boxed list. Clicking anywhere that isn't a note's own text opens the markdown there. */
export function NoteList({ topics, notes, run, focus, adding, onAdded, onMarkdown, empty }: ListProps) {
  const topicsId = useId();
  const box = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(false);
  const [open, setOpen] = useState(() => new Set<string>(focus ? [focus] : []));
  const keys = useRef(new Map<string, string>()); // a renamed note keeps its first id as React key
  const keyOf = (id: string) => keys.current.get(id) ?? id;

  // Arriving from the jump menu.
  useEffect(() => {
    if (focus && allNotes(topics).some((n) => n.id === focus && n.body)) setOpen((s) => new Set(s).add(keyOf(focus)));
    else if (focus) setOpen((s) => new Set([...s].filter((k) => k !== keyOf(focus))));
  }, [focus]);

  const toMarkdown = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    // A click that only finishes an edit shouldn't also switch views.
    if (wasEditing.current || target.closest('[role="button"], button, a, input, textarea') || getSelection()?.toString()) return;
    const distance = (el: Element) => {
      const r = el.getBoundingClientRect();
      return Math.max(r.top - e.clientY, e.clientY - r.bottom, 0);
    };
    const nearest = [...box.current!.querySelectorAll('[data-note]')].sort((a, b) => distance(a) - distance(b))[0];
    const note = notes.find((n) => n.id === (nearest as HTMLElement | undefined)?.dataset.note);
    onMarkdown(note ? { note, y: nearest!.getBoundingClientRect().top - box.current!.getBoundingClientRect().top } : null);
  };

  return (
    <div
      ref={box}
      className="pad-inline pad-inline-view editable notes-box"
      onMouseDown={() => {
        const active = document.activeElement;
        wasEditing.current = active !== box.current && !!active?.closest('.note-field, .note-drawer') && box.current!.contains(active);
      }}
      onClick={toMarkdown}
    >
      <datalist id={topicsId}>
        {topics.map((t) => (
          <option key={t.name} value={t.name} />
        ))}
      </datalist>
      {adding && <AddNote topicsId={topicsId} run={run} onClose={onAdded} />}
      {notes.length === 0 && !adding && <p className="dim">{empty}</p>}
      <ul className="notes">
        {notes.map((n) => (
          <NoteRow
            key={keyOf(n.id)}
            note={n}
            open={open.has(keyOf(n.id))}
            setOpen={(on) =>
              setOpen((s) => {
                const next = new Set(s);
                if (on) next.add(keyOf(n.id));
                else next.delete(keyOf(n.id));
                return next;
              })
            }
            onRename={(from, to) => from !== to && keys.current.set(to, keyOf(from))}
            run={run}
            topicsId={topicsId}
            focused={n.id === focus}
          />
        ))}
      </ul>
    </div>
  );
}
