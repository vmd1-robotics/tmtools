/** Turns team statistics into the tiles and rows the stats panel shows. Only real values: a
 *  figure that is not known is left out (tiles) or shown as a dash (tables). */
import type { EmceeMatch, EmceeMatches, TeamStats, Wlt } from '../api';

export const wlt = (r: Wlt): string => `${r.wins}-${r.losses}-${r.ties}`;
export const num = (v: number | null | undefined, digits?: number): string =>
  v === null || v === undefined ? '—' : digits === undefined ? String(v) : v.toFixed(digits);
export const pct = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);

export interface Tile {
  label: string;
  value: string;
  season?: boolean;
}

const MAX_TILES = 6;

/** VIQRC plays teamwork matches: one shared score, no opponents, so nothing about winning,
 *  red/blue or autonomous applies. */
const VS_ONLY = new Set([
  'Record', 'Qual Record', 'Qual Win %', 'Autonomous Win %', 'Event AWPs', 'Event Auto Win %', 'Auto Points',
  'Win Points', 'Strength', 'Avg Points Conceded', 'Avg Point Margin',
]);
export const forProgram = <T extends { label: string }>(rows: T[], iq: boolean): T[] => (iq ? rows.filter((r) => !VS_ONLY.has(r.label)) : rows);

export function tiles(t: TeamStats, iq = false): Tile[] {
  const e = t.event;
  const s = t.season;
  const all: (Tile | false)[] = [
    !!e && e.played > 0 && { label: 'Record', value: wlt(e) },
    !!e && e.sp !== null && { label: 'Strength', value: num(e.sp) },
    !!e && e.avg_score !== null && { label: 'Event Avg Points', value: num(e.avg_score) },
    !!s && s.high_score !== null && { label: 'Season-High Score', value: num(s.high_score), season: true },
    !!s && s.avg_qual_rank !== null && { label: 'Avg Qual Rank (AQR)', value: num(s.avg_qual_rank), season: true },
    !!s && s.avg_score !== null && { label: 'Avg Points', value: num(s.avg_score), season: true },
    !!s && s.avg_high_score !== null && { label: 'Avg High Score', value: num(s.avg_high_score), season: true },
    !!s && s.win_pct !== null && { label: 'Qual Win %', value: pct(s.win_pct), season: true },
    !!s && s.skills_rank !== null && { label: 'Skills Rank', value: num(s.skills_rank), season: true },
  ];
  return forProgram(all.filter((x): x is Tile => !!x), iq).slice(0, MAX_TILES);
}

export interface Row {
  label: string;
  value: (t: TeamStats) => number | null | undefined;
  text: (t: TeamStats) => string;
  lowerWins?: boolean;
}

const row = (label: string, value: Row['value'], text: (v: number | null | undefined) => string = num, lowerWins = false): Row => ({
  label,
  value,
  text: (t) => text(value(t)),
  lowerWins,
});
const winShare = (r: Wlt | null | undefined): number | null => {
  const played = r ? r.wins + r.losses + r.ties : 0;
  return r && played ? (r.wins + r.ties / 2) / played : null;
};

export const EVENT_ROWS: Row[] = [
  row('Rank', (t) => t.event?.rank, num, true),
  { label: 'Record', value: (t) => winShare(t.event), text: (t) => (t.event ? wlt(t.event) : '—') },
  row('Event AWPs', (t) => t.event?.awps),
  row('Event Auto Win %', (t) => t.event?.auto_win_pct, pct),
  row('Auto Points', (t) => t.event?.ap),
  row('Event Total Points', (t) => t.event?.total_points),
  row('Event Average Points', (t) => t.event?.avg_score),
  row('Win Points', (t) => t.event?.wp),
  row('Strength', (t) => t.event?.sp),
];

export const SEASON_ROWS: Row[] = [
  { label: 'Qual Record', value: (t) => winShare(t.season), text: (t) => (t.season ? wlt(t.season) : '—') },
  row('Qual Win %', (t) => t.season?.win_pct, pct),
  row('Autonomous Win %', (t) => t.season?.auto_win_pct, pct),
  row('Avg Points Scored', (t) => t.season?.avg_scored ?? t.season?.avg_score),
  row('Avg Points Conceded', (t) => t.season?.avg_conceded, num, true),
  row('Avg Point Margin', (t) => t.season?.avg_margin),
  row('Average Qual Rank (AQR)', (t) => t.season?.avg_qual_rank, num, true),
  row('Number of Events', (t) => t.season?.events),
  row('Average High Score', (t) => t.season?.avg_high_score),
  row('Season-High Score', (t) => t.season?.high_score),
];

/** Indexes of the best value(s) in a row; nothing is highlighted unless at least two teams differ. */
export function best(values: (number | null | undefined)[], lowerWins = false): Set<number> {
  const known = values.filter((v): v is number => typeof v === 'number');
  if (known.length < 2 || new Set(known).size < 2) return new Set();
  const top = lowerWins ? Math.min(...known) : Math.max(...known);
  return new Set(values.flatMap((v, i) => (v === top ? [i] : [])));
}

/** The match to show while the emcee has not picked one: on the field, else up next. */
export function followed(matches: EmceeMatches | undefined): EmceeMatch | null {
  if (!matches) return null;
  const { current, next, schedule } = matches;
  return current ?? next ?? schedule[schedule.length - 1] ?? null;
}

export function matchStatus(match: EmceeMatch, matches: EmceeMatches): 'On field' | 'Up next' | 'Played' | 'Scheduled' {
  if (match.played) return 'Played';
  if (matches.current?.key === match.key) return 'On field';
  if (matches.next?.key === match.key) return 'Up next';
  return 'Scheduled';
}

export function ago(iso: string, now: number = Date.now()): string {
  const then = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`).getTime();
  const min = Math.max(0, Math.round((now - then) / 60_000));
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}
