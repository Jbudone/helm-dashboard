import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { ApiError, api } from './api';
import type { ApiToken, Invite, Me, Pad, PadSummary, Project, Todo, UserRef, UserSettings } from '../shared/types';

// Lists refetch on an interval so changes made by agents or friends show up.
const LIVE = { refetchInterval: 30_000 } as const;

export const useAuthStatus = () =>
  useQuery({ queryKey: ['auth-status'], queryFn: () => api<{ needsSetup: boolean }>('/auth/status') });

/** The signed-in user, or null when signed out. */
export const useMe = () =>
  useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api<Me>('/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });

/** For use inside the signed-in shell, where `me` is always present. */
export function useUser(): Me {
  const { data } = useMe();
  if (!data) throw new Error('useUser outside the signed-in shell');
  return data;
}

export function useApiMutation<TVars, TOut>(fn: (v: TVars) => Promise<TOut>, invalidate: QueryKey[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => Promise.all(invalidate.map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    // One at a time: each save sends everything, so an earlier one arriving late would undo a later one.
    scope: { id: 'settings' },
    mutationFn: (settings: UserSettings) => api<UserSettings>('/me/settings', { method: 'PUT', body: settings }),
    onMutate: (settings) => {
      qc.setQueryData<Me | null>(['me'], (me) => (me ? { ...me, settings } : me));
    },
    onError: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });
}

export const useUsers = () => useQuery({ queryKey: ['users'], queryFn: () => api<UserRef[]>('/users'), staleTime: 60_000 });

// ---- todos -------------------------------------------------------------------

const TODO_KEYS: QueryKey[] = [['projects'], ['todos']];

export const useProjects = () => useQuery({ queryKey: ['projects'], queryFn: () => api<Project[]>('/projects'), ...LIVE });
export const useTodos = () => useQuery({ queryKey: ['todos'], queryFn: () => api<Todo[]>('/todos'), ...LIVE });

export const useCreateProject = () =>
  useApiMutation((body: { name: string; color?: string }) => api<Project>('/projects', { body }), TODO_KEYS);
export const useUpdateProject = () =>
  useApiMutation(
    ({ id, ...body }: { id: string; name?: string; color?: string; archived?: boolean }) =>
      api<Project>(`/projects/${id}`, { method: 'PATCH', body }),
    TODO_KEYS,
  );
export const useDeleteProject = () =>
  useApiMutation((id: string) => api(`/projects/${id}`, { method: 'DELETE' }), TODO_KEYS);

export const useCreateTodo = () =>
  useApiMutation(
    ({ projectId, ...body }: { projectId: string; title: string; priority?: number; dueDate?: string | null; footnotes?: string }) =>
      api<Todo>(`/projects/${projectId}/todos`, { body }),
    TODO_KEYS,
  );
export const useDeleteTodo = () => useApiMutation((id: string) => api(`/todos/${id}`, { method: 'DELETE' }), TODO_KEYS);

export type TodoPatch = Partial<Pick<Todo, 'title' | 'priority' | 'dueDate' | 'footnotes' | 'done' | 'projectId'>>;

export function useUpdateTodo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & TodoPatch) => api<Todo>(`/todos/${id}`, { method: 'PATCH', body }),
    onMutate: async ({ id, ...patch }) => {
      await qc.cancelQueries({ queryKey: ['todos'] });
      const before = qc.getQueryData<Todo[]>(['todos']);
      qc.setQueryData<Todo[]>(['todos'], (list) => list?.map((t) => (t.id === id ? { ...t, ...patch } : t)));
      return { before };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(['todos'], ctx?.before),
    onSettled: () => Promise.all(TODO_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

// ---- pads --------------------------------------------------------------------

export const usePads = () => useQuery({ queryKey: ['pads'], queryFn: () => api<PadSummary[]>('/pads'), ...LIVE });
export const usePad = (id: string | undefined) =>
  useQuery({ queryKey: ['pad', id], queryFn: () => api<Pad>(`/pads/${id}`), enabled: !!id, ...LIVE, retry: false });

export const useCreatePad = () =>
  useApiMutation((body: { title?: string; content?: string }) => api<Pad>('/pads', { body }), [['pads']]);
export const useDeletePad = () => useApiMutation((id: string) => api(`/pads/${id}`, { method: 'DELETE' }), [['pads']]);

export function useSavePad() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; title?: string; content?: string }) =>
      api<Pad>(`/pads/${id}`, { method: 'PATCH', body }),
    onSuccess: (pad) => {
      qc.setQueryData(['pad', pad.id], pad);
      qc.invalidateQueries({ queryKey: ['pads'] });
    },
  });
}

// ---- sharing (projects and pads use the same shape) -----------------------------

export type ShareKind = 'projects' | 'pads';
const shareKeys = (kind: ShareKind): QueryKey[] => (kind === 'projects' ? TODO_KEYS : [['pads'], ['pad']]);

export const useSetMember = (kind: ShareKind) =>
  useApiMutation(
    ({ id, userId, role }: { id: string; userId: string; role: 'viewer' | 'editor' }) =>
      api(`/${kind}/${id}/members/${userId}`, { method: 'PUT', body: { role } }),
    shareKeys(kind),
  );
export const useRemoveMember = (kind: ShareKind) =>
  useApiMutation(
    ({ id, userId }: { id: string; userId: string }) => api(`/${kind}/${id}/members/${userId}`, { method: 'DELETE' }),
    shareKeys(kind),
  );

// ---- tokens & invites ----------------------------------------------------------

export const useTokens = () => useQuery({ queryKey: ['tokens'], queryFn: () => api<ApiToken[]>('/tokens') });
export const useCreateToken = () =>
  useApiMutation(
    (body: { name: string; scope: 'read' | 'write' }) => api<ApiToken & { token: string }>('/tokens', { body }),
    [['tokens']],
  );
export const useRevokeToken = () => useApiMutation((id: string) => api(`/tokens/${id}`, { method: 'DELETE' }), [['tokens']]);

export const useInvites = (enabled: boolean) =>
  useQuery({ queryKey: ['invites'], queryFn: () => api<Invite[]>('/invites'), enabled });
export const useCreateInvite = () => useApiMutation(() => api<Invite>('/invites', { method: 'POST' }), [['invites']]);
export const useDeleteInvite = () =>
  useApiMutation((code: string) => api(`/invites/${code}`, { method: 'DELETE' }), [['invites']]);
