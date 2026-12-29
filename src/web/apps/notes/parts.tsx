import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { DAILY_REVIEWS, dueNotes } from '../../../shared/notes';
import type { Note } from '../../../shared/types';
import { errorText } from '../../api';
import { timeAgo } from '../../lib/dates';
import { ConfirmButton, Icon } from '../../ui';
import { Markdown } from '../scratchpad/PadsPage';
import { useCreateNote, useDeleteNote, useNotes, useReviewNote, useUpdateNote } from './hooks';

const LAST_TOPIC = 'helm.notes.topic';

export const topicsOf = (notes: Note[]) => [...new Set(notes.map((n) => n.topic))].sort((a, b) => a.localeCompare(b));

function TopicInput({ value, onChange, className = 'input' }: { value: string; onChange: (v: string) => void; className?: string }) {
  const topics = topicsOf(useNotes().data ?? []);
  const listId = useId();
  return (
    <>
      <input className={className} list={listId} aria-label="Topic" placeholder="Topic" maxLength={60} value={value} onChange={(e) => onChange(e.target.value)} />
      <datalist id={listId}>
        {topics.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
    </>
  );
}

/** Type, Enter, done. The topic sticks, so several notes in a row are quick. */
export function AddNote() {
  const create = useCreateNote();
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState(() => localStorage.getItem(LAST_TOPIC) ?? '');
  const [body, setBody] = useState('');
  const [details, setDetails] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  return (
    <form
      className="note-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim() || create.isPending) return;
        create.mutate(
          { title, topic, body },
          {
            onSuccess: () => {
              localStorage.setItem(LAST_TOPIC, topic.trim());
              setTitle('');
              setBody('');
              setDetails(false);
              titleRef.current?.focus();
            },
          },
        );
      }}
    >
      <div className="note-add-row">
        <input ref={titleRef} className="input note-add-title" aria-label="New note" placeholder="Something to remember…" maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} />
        <TopicInput className="input note-add-topic" value={topic} onChange={setTopic} />
        <button type="button" className="btn" aria-expanded={details} onClick={() => setDetails(!details)}>
          Details
        </button>
        <button className="btn primary" disabled={create.isPending || !title.trim()}>
          Add
        </button>
      </div>
      {details && (
        <textarea className="textarea" rows={4} aria-label="Details (optional, markdown)" placeholder="Longer description, in markdown…" maxLength={20000} value={body} onChange={(e) => setBody(e.target.value)} />
      )}
      {create.error && <p className="error">{errorText(create.error)}</p>}
    </form>
  );
}

function EditNote({ note, onClose }: { note: Note; onClose: () => void }) {
  const update = useUpdateNote();
  const remove = useDeleteNote();
  const [title, setTitle] = useState(note.title);
  const [topic, setTopic] = useState(note.topic);
  const [body, setBody] = useState(note.body);
  return (
    <form
      className="col"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate({ id: note.id, title, topic, body }, { onSuccess: onClose });
      }}
    >
      <input className="input" aria-label="Note" autoFocus required maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} />
      <TopicInput value={topic} onChange={setTopic} />
      <textarea className="textarea" rows={6} aria-label="Details (markdown)" placeholder="Longer description, in markdown…" maxLength={20000} value={body} onChange={(e) => setBody(e.target.value)} />
      {(update.error || remove.error) && <p className="error">{errorText(update.error ?? remove.error)}</p>}
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn primary" disabled={update.isPending || !title.trim()}>
          Save
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <span className="grow" />
        <ConfirmButton label="Delete" confirm="Really delete?" onConfirm={() => remove.mutate(note.id)} />
      </div>
    </form>
  );
}

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** One note: a headline that opens to its details and actions. */
export function NoteRow({ note, showTopic, focused }: { note: Note; showTopic?: boolean; focused?: boolean }) {
  const review = useReviewNote();
  const update = useUpdateNote();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const busy = review.isPending || update.isPending;
  const error = review.error ?? update.error;

  useEffect(() => {
    if (!focused) return;
    setOpen(true);
    ref.current?.scrollIntoView({ block: 'center' });
  }, [focused]);

  return (
    <div ref={ref} className={`note ${note.retiredAt ? 'retired' : ''}`}>
      <button type="button" className="note-head" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <span className="note-chevron">
          <Icon name="chevron" size={16} />
        </span>
        <span className="note-title">{note.title}</span>
        {note.body && !open && <span className="dim" title="Has details">…</span>}
        {note.pinned && (
          <span className="note-pin">
            <Icon name="pin" size={14} />
            <span className="sr-only">Pinned</span>
          </span>
        )}
        {showTopic && <span className="badge">{note.topic}</span>}
      </button>
      {open && (
        <div className="note-body" id={panelId}>
          {editing ? (
            <EditNote note={note} onClose={() => setEditing(false)} />
          ) : (
            <>
              {note.body && <Markdown source={note.body} />}
              <div className="row wrap" style={{ gap: 8 }}>
                {note.retiredAt ? (
                  <button type="button" className="btn" disabled={busy} onClick={() => update.mutate({ id: note.id, retired: false })}>
                    Restore
                  </button>
                ) : (
                  <>
                    <button type="button" className="btn" disabled={busy} title="Bring it back after a longer gap" onClick={() => review.mutate({ id: note.id, outcome: 'keep' })}>
                      Keep practicing
                    </button>
                    <button type="button" className="btn" disabled={busy} title="Retire it: hidden, but still searchable" onClick={() => review.mutate({ id: note.id, outcome: 'got_it' })}>
                      Got it
                    </button>
                    <button type="button" className="btn" disabled={busy} aria-pressed={note.pinned} title="Pinned notes come back at least weekly" onClick={() => update.mutate({ id: note.id, pinned: !note.pinned })}>
                      {note.pinned ? 'Unpin' : 'Pin'}
                    </button>
                  </>
                )}
                <button type="button" className="btn ghost" onClick={() => setEditing(true)}>
                  Edit
                </button>
              </div>
              <p className="dim small">
                Added {timeAgo(note.createdAt)} ·{' '}
                {note.retiredAt ? `retired ${timeAgo(note.retiredAt)}` : note.nextReviewAt <= Date.now() ? 'ready to review' : `back ${day(note.nextReviewAt)}`}
              </p>
            </>
          )}
          {error && <p className="error">{errorText(error)}</p>}
        </div>
      )}
    </div>
  );
}

/** Today's handful of due notes. Stops at DAILY_REVIEWS so a backlog never becomes a chore. */
export function ReviewList({ notes }: { notes: Note[] }) {
  const [more, setMore] = useState(false);
  const due = dueNotes(notes, Date.now());
  const midnight = new Date().setHours(0, 0, 0, 0);
  const reviewed = notes.filter((n) => (n.lastReviewedAt ?? 0) >= midnight).length;
  const shown = more ? due : due.slice(0, Math.max(0, DAILY_REVIEWS - reviewed));
  const waiting = due.length - shown.length;
  return (
    <div className="notes">
      {shown.map((n) => (
        <NoteRow key={n.id} note={n} showTopic />
      ))}
      {shown.length === 0 && <p className="dim">{reviewed ? 'Done for today.' : 'Nothing to review. New notes come back the next day.'}</p>}
      {waiting > 0 && (
        <div>
          <button type="button" className="btn ghost" onClick={() => setMore(true)}>
            Show {waiting} more waiting
          </button>
        </div>
      )}
    </div>
  );
}

/** A collapsible group of notes. */
export function NoteGroup(props: { title: string; count: number; open: boolean; onToggle: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-label={props.title}>
      <h3>
        <button type="button" className="note-group" aria-expanded={props.open} aria-controls={id} onClick={props.onToggle}>
          <span className="note-chevron">
            <Icon name="chevron" size={16} />
          </span>
          <span>{props.title}</span>
          <span className="mono small dim">{props.count}</span>
        </button>
      </h3>
      {props.open && (
        <div className="notes" id={id}>
          {props.children}
        </div>
      )}
    </section>
  );
}
