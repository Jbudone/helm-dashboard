import { useMutation, useMutationState, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { parseNotes, stampNotes } from '../../../shared/notes';
import type { NotesDoc } from '../../../shared/types';
import { ApiError, api } from '../../api';
import { useUser } from '../../hooks';

const KEY = ['notes'];
const LOAD = { queryKey: KEY, queryFn: () => api<NotesDoc>('/notes/text') };

type Edit = (text: string) => string;

/** Today here, not on the server, as YYYY-MM-DD. */
export function today(): string {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

const put = (body: NotesDoc) => api<NotesDoc>('/notes/text', { method: 'PUT', body: { ...body, today: today() } });

/** Stores a save's result, and drops any reload that started before it. */
async function adopt(qc: QueryClient, doc: NotesDoc) {
  await qc.cancelQueries({ queryKey: KEY });
  qc.setQueryData(KEY, doc);
}

/** The user's notes, including edits still on their way to the server. */
export function useNotes() {
  const query = useQuery({ ...LOAD, refetchInterval: 30_000 });
  const pending = useMutationState({ filters: { mutationKey: KEY, status: 'pending' }, select: (m) => m.state.variables as Edit });
  const saved = query.data?.text;
  return useMemo(() => {
    let text = saved ?? '';
    for (const edit of pending) {
      try {
        text = edit(text);
      } catch {
        // Already part of the saved text; the mutation reports real failures.
      }
    }
    return { loaded: saved !== undefined, saving: pending.length > 0, error: query.error, text, topics: parseNotes(text) };
  }, [saved, query.error, pending]);
}

/** Runs small edits on the notes one after another, shows them at once, and can undo the last. */
export function useEditNotes(text: string) {
  const qc = useQueryClient();
  const [failed, setFailed] = useState<unknown>(null);
  const [undo, setUndo] = useState<{ label: string; before: string; after: string } | null>(null);
  const save = useMutation({
    mutationKey: KEY,
    scope: { id: 'notes' },
    mutationFn: async (edit: Edit) => {
      let doc = qc.getQueryData<NotesDoc>(KEY) ?? (await api<NotesDoc>('/notes/text'));
      for (let tries = 0; ; tries++) {
        try {
          const next = await put({ text: edit(doc.text), version: doc.version });
          await adopt(qc, next);
          return { before: doc.text, after: next.text };
        } catch (e) {
          // Changed elsewhere: make the same edit on the latest text.
          if (!(e instanceof ApiError && e.status === 409) || tries === 3) throw e;
          doc = await api<NotesDoc>('/notes/text');
        }
      }
    },
    onError: () => qc.invalidateQueries({ queryKey: KEY }),
  });

  /** Returns false, and shows why, when the edit isn't possible. `undoLabel` offers an undo. */
  const run = (edit: Edit, undoLabel?: string): boolean => {
    try {
      edit(text);
    } catch (e) {
      setFailed(e);
      return false;
    }
    setFailed(null);
    setUndo(null);
    save
      .mutateAsync(edit)
      .then((r) => undoLabel && setUndo({ label: undoLabel, ...r }))
      .catch(setFailed);
    return true;
  };

  return {
    run,
    error: failed,
    // Only while nothing else has changed since.
    undo: undo && undo.after === text ? { label: undo.label, run: () => run((now) => (now === undo.after ? undo.before : now)) } : null,
  };
}
export type RunEdit = ReturnType<typeof useEditNotes>['run'];

// ---- the markdown editor's draft ---------------------------------------------------

/** Unsaved markdown is kept on this device, so a syntax error or a closed tab loses nothing. */
export function useDraftStore() {
  const key = `helm.notes.draft.${useUser().id}`;
  return useMemo(
    () => ({
      read: (): NotesDoc | null => {
        try {
          const d = JSON.parse(localStorage.getItem(key) ?? 'null');
          return typeof d?.text === 'string' && typeof d?.version === 'number' ? d : null;
        } catch {
          return null;
        }
      },
      write: (doc: NotesDoc) => {
        try {
          localStorage.setItem(key, JSON.stringify(doc));
        } catch {}
      },
      clear: () => {
        try {
          localStorage.removeItem(key);
        } catch {}
      },
    }),
    [key],
  );
}

export function useSaveText() {
  const qc = useQueryClient();
  return async (doc: NotesDoc) => {
    stampNotes(doc.text, today()); // throws the syntax error without a round trip
    const saved = await put(doc);
    await adopt(qc, saved);
    return saved;
  };
}
