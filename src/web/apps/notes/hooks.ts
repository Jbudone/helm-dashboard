import { useQuery } from '@tanstack/react-query';
import type { Note } from '../../../shared/types';
import { api } from '../../api';
import { useApiMutation } from '../../hooks';

const KEYS = [['notes']];

export type NoteFields = Partial<Pick<Note, 'topic' | 'title' | 'body' | 'pinned'>>;

/** All of the user's notes, newest first, retired ones included. */
export const useNotes = () => useQuery({ queryKey: ['notes'], queryFn: () => api<Note[]>('/notes'), refetchInterval: 30_000 });
export const useCreateNote = () => useApiMutation((body: NoteFields) => api<Note>('/notes', { body }), KEYS);
export const useUpdateNote = () =>
  useApiMutation(
    ({ id, ...body }: { id: string; retired?: boolean } & NoteFields) => api<Note>(`/notes/${id}`, { method: 'PATCH', body }),
    KEYS,
  );
export const useReviewNote = () =>
  useApiMutation(({ id, outcome }: { id: string; outcome: 'keep' | 'got_it' }) => api<Note>(`/notes/${id}/review`, { body: { outcome } }), KEYS);
export const useDeleteNote = () => useApiMutation((id: string) => api(`/notes/${id}`, { method: 'DELETE' }), KEYS);
