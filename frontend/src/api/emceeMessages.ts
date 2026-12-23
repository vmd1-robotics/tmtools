import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/http';

export interface StaffEmceeMessage {
  id: string;
  timer_entity_id: string;
  text: string;
  urgent: boolean;
  created_by: string | null;
  created_at: string;
  acknowledged_at: string | null;
}

const path = (entityId: string) => `/api/v1/timers/${encodeURIComponent(entityId)}/messages`;
const key = (entityId: string) => ['timers', entityId, 'messages'];

/** Messages sent to the given emcee pages, newest first. */
export function useEmceeMessages(entityIds: string[]) {
  const results = useQueries({
    queries: entityIds.map((id) => ({ queryKey: key(id), queryFn: () => apiFetch<StaffEmceeMessage[]>(path(id)), refetchInterval: 5000 })),
  });
  return results.flatMap((r) => r.data ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function useSendEmceeMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ entityIds, text, urgent }: { entityIds: string[]; text: string; urgent: boolean }) =>
      Promise.all(entityIds.map((id) => apiFetch<StaffEmceeMessage>(path(id), { method: 'POST', body: { text, urgent } }))),
    onSettled: () => qc.invalidateQueries({ queryKey: ['timers'] }),
  });
}

export function useDeleteEmceeMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (m: StaffEmceeMessage) => apiFetch<void>(`${path(m.timer_entity_id)}/${m.id}`, { method: 'DELETE' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['timers'] }),
  });
}
