import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NotesSyntaxError, lineOf, parseNotes } from '../../../shared/notes';
import type { Note, NotesDoc } from '../../../shared/types';
import { ApiError, api, errorText } from '../../api';
import { useDraftStore, useSaveText } from './hooks';

const AUTOSAVE_MS = 700;

const EXAMPLE = `# Shell
## P1
- Ctrl+R searches your history
  An optional description goes here, indented by two spaces.
## P2
- A note you mostly know by now`;

export function syntaxError(text: string): NotesSyntaxError | null {
  try {
    parseNotes(text);
    return null;
  } catch (e) {
    if (e instanceof NotesSyntaxError) return e;
    throw e;
  }
}

/** Where to put the cursor: at the end of a note's line, `y` pixels below the top of the box. */
export interface Spot {
  note: Pick<Note, 'id' | 'title'>;
  y: number;
}

/** How far down the text a position is, wrapped lines included. */
function topOf(el: HTMLTextAreaElement, position: number): number {
  const copy = el.cloneNode() as HTMLTextAreaElement;
  copy.removeAttribute('id');
  copy.style.cssText = `position:absolute;visibility:hidden;field-sizing:fixed;height:0;min-height:0;width:${el.offsetWidth}px`;
  copy.value = el.value.slice(0, position);
  el.after(copy);
  const top = copy.scrollHeight - parseFloat(getComputedStyle(el).paddingBottom) - parseFloat(getComputedStyle(el).lineHeight);
  copy.remove();
  return top;
}

/** The whole notes text, autosaved whenever it is valid. Leaving it goes back to the list once it is saved. */
export function MarkdownEditor({ saved, spot, focus, onLeave }: { saved: NotesDoc; spot: Spot | null; focus: boolean; onLeave: () => void }) {
  const drafts = useDraftStore();
  const saveText = useSaveText();
  const area = useRef<HTMLTextAreaElement>(null);
  const [initial] = useState(() => drafts.read());
  const [text, setText] = useState(initial?.text ?? saved.text);
  const [dirty, setDirty] = useState(!!initial);
  const [problem, setProblem] = useState<unknown>(null);
  // `version` is the one this text is based on; `saving` keeps saves in order.
  const state = useRef({ text, dirty, version: initial?.version ?? saved.version, saving: false });
  state.current.text = text;
  state.current.dirty = dirty;

  const invalid = syntaxError(text);
  const conflict = problem instanceof ApiError && problem.status === 409;

  // Take changes made elsewhere while there is nothing unsaved and nobody is typing.
  useEffect(() => {
    const now = state.current;
    if (now.dirty || now.saving || saved.version <= now.version || document.activeElement === area.current) return;
    now.version = saved.version;
    setText(saved.text);
  }, [saved.version]);

  const inFlight = useRef<Promise<void>>(Promise.resolve());
  const save = () => (inFlight.current = inFlight.current.then(saveNow));
  const saveNow = async () => {
    const now = state.current;
    if (now.saving || !now.dirty || syntaxError(now.text)) return;
    now.saving = true;
    const sent = now.text;
    try {
      const doc = await saveText({ text: sent, version: now.version });
      now.version = doc.version;
      setProblem(null);
      if (now.text === sent) {
        drafts.clear();
        now.dirty = false;
        setDirty(false);
      } else {
        drafts.write({ text: now.text, version: now.version });
      }
    } catch (e) {
      setProblem(e);
    } finally {
      now.saving = false;
    }
  };

  useEffect(() => {
    if (!dirty || conflict) return;
    const t = setTimeout(save, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [text, dirty, conflict]);

  // Leaving: save right away. If that fails, the draft is still on this device.
  useEffect(() => () => void save(), []);

  useLayoutEffect(() => {
    const el = area.current!;
    if (!focus) return;
    el.focus({ preventScroll: true });
    const line = spot ? lineOf(el.value, spot.note) : 0;
    const end = el.value.split('\n').slice(0, line + 1).join('\n').length;
    el.setSelectionRange(end, end);
    if (spot) el.scrollTop = topOf(el, end) - spot.y;
  }, []);

  const leave = () => {
    if (state.current.dirty) void save();
    else onLeave();
  };
  // Once everything is saved or discarded, go back to the list unless someone is still typing.
  const wasDirty = useRef(dirty);
  useEffect(() => {
    if (wasDirty.current && !dirty && document.activeElement !== area.current) onLeave();
    wasDirty.current = dirty;
  }, [dirty]);

  const goToLine = (line: number) => {
    const el = area.current!;
    const lines = text.split('\n');
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(start, start + lines[line - 1]!.length);
    el.scrollTop = topOf(el, start) - el.clientHeight / 3;
  };

  const discard = (doc: NotesDoc) => {
    drafts.clear();
    state.current.version = doc.version;
    state.current.dirty = false;
    setDirty(false);
    setText(doc.text);
  };

  /** After a conflict: keep this text, or take the other one. */
  const resolve = async (keep: boolean) => {
    try {
      const latest = await api<NotesDoc>('/notes/text');
      state.current.version = latest.version;
      if (keep) {
        drafts.write({ text, version: latest.version });
      } else {
        discard(latest);
      }
      setProblem(null);
    } catch (e) {
      setProblem(e);
    }
  };

  return (
    <div className="col" style={{ gap: 8 }}>
      <textarea
        ref={area}
        className={`textarea pad-inline pad-inline-text notes-box ${invalid ? 'invalid' : ''}`}
        aria-label="All notes (markdown)"
        aria-invalid={!!invalid}
        aria-describedby="notes-text-status"
        placeholder={EXAMPLE}
        value={text}
        spellCheck
        onChange={(e) => {
          setText(e.target.value);
          setDirty(true);
          drafts.write({ text: e.target.value, version: state.current.version });
        }}
        onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
        // Switching to another window also blurs, but keeps this the active element.
        onBlur={(e) => document.activeElement !== e.currentTarget && leave()}
      />
      <div id="notes-text-status" className="row between wrap small dim" role="status">
        {invalid ? (
          <>
            <span className="error grow">Not saved. {invalid.message}</span>
            <button type="button" className="btn" onClick={() => goToLine(invalid.line)}>
              Go to line {invalid.line}
            </button>
            <button type="button" className="btn" onClick={() => discard(saved)}>
              Discard my changes
            </button>
          </>
        ) : conflict ? (
          <>
            <span className="error grow">Not saved. Your notes were changed somewhere else in the meantime.</span>
            <button type="button" className="btn" onClick={() => resolve(false)}>
              Load the other version
            </button>
            <button type="button" className="btn" onClick={() => resolve(true)}>
              Keep this one
            </button>
          </>
        ) : problem ? (
          <>
            <span className="error grow">Not saved. {errorText(problem)}</span>
            <button type="button" className="btn" onClick={save}>
              Try again
            </button>
          </>
        ) : (
          <>
            <span>{dirty ? 'Saving…' : 'Saved'}</span>
            <span>Markdown · Esc to finish</span>
          </>
        )}
      </div>
    </div>
  );
}
