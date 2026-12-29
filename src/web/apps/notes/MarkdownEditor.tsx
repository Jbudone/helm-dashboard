import { useEffect, useRef, useState } from 'react';
import { NotesSyntaxError, parseNotes } from '../../../shared/notes';
import type { NotesDoc } from '../../../shared/types';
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

/** The whole notes text, autosaved whenever it is valid. */
export function MarkdownEditor({ saved }: { saved: NotesDoc }) {
  const drafts = useDraftStore();
  const saveText = useSaveText();
  const area = useRef<HTMLTextAreaElement>(null);
  const [initial] = useState(() => drafts.read());
  const [text, setText] = useState(initial?.text ?? saved.text);
  const [dirty, setDirty] = useState(!!initial);
  const [problem, setProblem] = useState<unknown>(null);
  // `version` is the one this text is based on; `saving` keeps saves in order.
  const state = useRef({ text, dirty, version: initial?.version ?? saved.version, saving: false, stamped: null as string | null });
  state.current.text = text;
  state.current.dirty = dirty;

  const invalid = syntaxError(text);
  const conflict = problem instanceof ApiError && problem.status === 409;

  // Take changes made elsewhere while there is nothing unsaved and nobody is typing.
  useEffect(() => {
    const now = state.current;
    if (now.dirty || now.saving || saved.version <= now.version || document.activeElement === area.current) return;
    now.version = saved.version;
    now.stamped = null;
    setText(saved.text);
  }, [saved.version]);

  const save = async () => {
    const now = state.current;
    if (now.saving || !now.dirty || syntaxError(now.text)) return;
    now.saving = true;
    const sent = now.text;
    try {
      const doc = await saveText({ text: sent, version: now.version });
      now.version = doc.version;
      now.stamped = doc.text;
      setProblem(null);
      if (now.text === sent) {
        drafts.clear();
        now.dirty = false;
        setDirty(false);
        // The dates Helm filled in appear once you stop typing here.
        if (document.activeElement !== area.current) setText(doc.text);
      } else {
        drafts.write({ text: now.text, version: now.version });
      }
    } catch (e) {
      setProblem(e);
    } finally {
      now.saving = false;
    }
    if (now.dirty && now.text !== sent) void save();
  };

  useEffect(() => {
    if (!dirty || conflict) return;
    const t = setTimeout(save, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [text, dirty, conflict]);

  // Leaving: save right away. If that fails, the draft is still on this device.
  useEffect(() => () => void save(), []);

  const goToLine = (line: number) => {
    const el = area.current!;
    const lines = text.split('\n');
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(start, start + lines[line - 1]!.length);
    el.scrollTop = ((line - 1) / lines.length) * el.scrollHeight - el.clientHeight / 3;
  };

  /** After a conflict: keep this text, or take the other one. */
  const resolve = async (keep: boolean) => {
    try {
      const latest = await api<NotesDoc>('/notes/text');
      state.current.version = latest.version;
      if (keep) {
        drafts.write({ text, version: latest.version });
      } else {
        drafts.clear();
        state.current.dirty = false;
        setDirty(false);
        setText(latest.text);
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
        className={`textarea pad-text notes-text ${invalid ? 'invalid' : ''}`}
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
        onBlur={() => {
          const now = state.current;
          if (now.dirty) void save();
          else if (now.stamped !== null) setText(now.stamped);
        }}
      />
      <div id="notes-text-status" className="row between wrap small dim" role="status">
        {invalid ? (
          <>
            <span className="error grow">Not saved. {invalid.message}</span>
            <button type="button" className="btn" onClick={() => goToLine(invalid.line)}>
              Go to line {invalid.line}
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
          <span>{dirty ? 'Saving…' : 'Saved'}</span>
        )}
      </div>
    </div>
  );
}
