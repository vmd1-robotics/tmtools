/** Data for the emcee page: token-gated endpoints under `/api/v1/public/emcee/{timer}`. */
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, ApiError } from '../../lib/http';
import type { AgendaItem, CaptureMoment, ReplayAction } from '../../types/api';

export interface EmceeMatch {
  key: string;
  label: string;
  round: string;
  number: number | string;
  division: string;
  red: string[];
  blue: string[];
  score: [number, number] | null;
  played: boolean;
  time_scheduled: number | null;
}
export interface EmceeMatches {
  program?: 'V5RC' | 'VIQRC';
  current: EmceeMatch | null;
  next: EmceeMatch | null;
  schedule: EmceeMatch[];
}
export interface EmceeMessage {
  id: string;
  text: string;
  urgent: boolean;
  created_by: string | null;
  created_at: string;
  acknowledged_at: string | null;
}
export interface Wlt {
  wins: number;
  losses: number;
  ties: number;
}
export interface EventStats extends Wlt {
  played: number;
  win_pct: number | null;
  avg_score: number | null;
  high_score: number | null;
  total_points: number | null;
  rank: number | null;
  wp: number | null;
  ap: number | null;
  sp: number | null;
  awps: number | null;
  auto_win_pct: number | null;
  skills: { rank: number | null; total: number | null; driver: number | null; programming: number | null } | null;
}
export interface SeasonStats extends Wlt {
  events: number;
  win_pct: number | null;
  avg_qual_rank: number | null;
  avg_score: number | null;
  high_score: number | null;
  avg_high_score: number | null;
  ap: number | null;
  auto_win_pct: number | null;
  skills_rank: number | null;
  skills_driver: number | null;
  skills_programming: number | null;
  results: { event: string | null; rank: number | null; finals_rank: number | null; wins: number; losses: number; ties: number }[];
  awards: { title: string; event: string | null }[];
  match_record?: Wlt;
  elim_record?: Wlt;
  avg_scored?: number;
  avg_conceded?: number;
  avg_margin?: number;
  recent?: { score: number; result: 'W' | 'L' | 'T' }[];
}
export interface TeamStats {
  team_number: string;
  team_name: string | null;
  organisation: string | null;
  location: string | null;
  robot_name: string | null;
  pit_location: string | null;
  in_event: boolean;
  event: EventStats | null;
  recent: { label: string; alliance: 'red' | 'blue'; score: number; against: number; result: 'W' | 'L' | 'T' }[];
  season: SeasonStats | null;
  problem: 'no_token' | 'unavailable' | null;
}
export interface TeamRef {
  team_number: string;
  team_name: string | null;
}
export interface ReplayRecording {
  id: string;
  match_type: string;
  match_number: string;
  teams: string[];
  status: string;
  moments: Pick<CaptureMoment, 'id' | 'number' | 'length_s' | 'status'>[];
}
export interface EmceeReplay {
  agent_connected: boolean;
  recordings: ReplayRecording[];
  player: { playing: boolean; paused?: boolean; rate?: number; label?: string };
  scoped: boolean;
  signed_in: boolean;
  can_control: boolean;
  can_switch_video: boolean;
}

export interface Emcee {
  entityId: string;
  token: string;
}

const base = (e: Emcee): string => `/api/v1/public/emcee/${encodeURIComponent(e.entityId)}`;
const key = (e: Emcee, ...rest: unknown[]) => ['emcee', e.entityId, e.token, ...rest];
const get = <T>(e: Emcee, path: string, query: Record<string, string | boolean | undefined> = {}) =>
  apiFetch<T>(`${base(e)}${path}`, { query: { token: e.token, ...query } });
const post = <T>(e: Emcee, path: string, body?: unknown) =>
  apiFetch<T>(`${base(e)}${path}`, { method: 'POST', query: { token: e.token }, body });

export const useMatches = (e: Emcee) =>
  useQuery({ queryKey: key(e, 'matches'), queryFn: () => get<EmceeMatches>(e, '/matches'), refetchInterval: 5000 });

export interface EmceeControls {
  tm_entity_id: string | null;
  audience: string | null;
  signed_in: boolean;
  can_control: boolean;
}

export const useControls = (e: Emcee) =>
  useQuery({ queryKey: key(e, 'controls'), queryFn: () => get<EmceeControls>(e, '/controls'), refetchInterval: 3000 });

export const useEmceeAgenda = (e: Emcee) =>
  useQuery({ queryKey: key(e, 'agenda'), queryFn: () => get<AgendaItem[]>(e, '/agenda'), refetchInterval: 60_000 });

export const useMessages = (e: Emcee) =>
  useQuery({ queryKey: key(e, 'messages'), queryFn: () => get<EmceeMessage[]>(e, '/messages'), refetchInterval: 15_000 });

export function useAcknowledge(e: Emcee) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => post<EmceeMessage>(e, `/messages/${id}/ack`),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(e, 'messages') }),
  });
}

export const useTeamList = (e: Emcee, enabled: boolean) =>
  useQuery({ queryKey: key(e, 'teams'), enabled, queryFn: () => get<TeamRef[]>(e, '/teams') });

const teamQuery = (e: Emcee, number: string) => ({
  queryKey: key(e, 'team', number),
  queryFn: () => get<TeamStats>(e, `/teams/${encodeURIComponent(number)}`),
  staleTime: 60_000,
  refetchInterval: 90_000,
  retry: (count: number, err: unknown) => !(err instanceof ApiError && err.status < 500) && count < 2,
});

export function useTeamStats(e: Emcee, numbers: string[]) {
  return useQueries({ queries: numbers.map((n) => teamQuery(e, n)) });
}

/** "Update stats": re-read VEX Events for these teams. */
export function useUpdateStats(e: Emcee) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (numbers: string[]) => {
      for (const n of numbers) {
        const fresh = await get<TeamStats>(e, `/teams/${encodeURIComponent(n)}`, { refresh: true });
        qc.setQueryData(key(e, 'team', n), fresh);
      }
    },
  });
}

export function useRefreshAll(e: Emcee) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: key(e) });
}

export const useReplay = (e: Emcee, replayId: string, allFields: boolean) =>
  useQuery({
    queryKey: key(e, 'replay', replayId, allFields),
    queryFn: () => get<EmceeReplay>(e, '/replay', { replay_id: replayId, all_fields: allFields }),
    refetchInterval: 2000,
  });

export function useReplayActions(e: Emcee, replayId: string) {
  const qc = useQueryClient();
  const onSettled = () => qc.invalidateQueries({ queryKey: key(e, 'replay') });
  return {
    play: useMutation({
      mutationFn: (b: { kind: 'moment' | 'recording'; id: string; rate: number }) =>
        post<unknown>(e, '/replay/play', { ...b, replay_id: replayId }),
      onSettled,
    }),
    control: useMutation({
      mutationFn: (b: { action: ReplayAction; value?: number }) => post<unknown>(e, '/replay/control', { ...b, replay_id: replayId }),
      onSettled,
    }),
    mark: useMutation({
      mutationFn: (b: { length_s: number; all_fields: boolean }) => post<unknown>(e, '/replay/mark', b),
      onSettled,
    }),
  };
}
