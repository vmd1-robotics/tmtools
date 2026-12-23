import { describe, expect, it } from 'vitest';
import type { EmceeMatch, TeamStats } from '../api';
import { EVENT_ROWS, best, followed, forProgram, matchStatus, tiles } from './model';

const match = (key: string, played = false): EmceeMatch => ({
  key, label: key, round: 'QUAL', number: 1, division: '1', red: [], blue: [], score: null, played, time_scheduled: null,
});

describe('emcee stats model', () => {
  it('leaves out tiles for figures that are not known', () => {
    const team = { event: null, season: { high_score: 50, avg_qual_rank: null, avg_score: 30, avg_high_score: null, win_pct: null, skills_rank: null } } as unknown as TeamStats;
    expect(tiles(team).map((t) => t.label)).toEqual(['Season-High Score', 'Avg Points']);
  });

  it('highlights the best value only when teams differ', () => {
    expect(best([2, 5, 1], true)).toEqual(new Set([2]));
    expect(best([4, 4, 3])).toEqual(new Set([0, 1]));
    expect(best([4, 4])).toEqual(new Set());
    expect(best([4, null])).toEqual(new Set());
  });

  it('drops winning and autonomous figures for VIQRC', () => {
    const team = { event: { played: 2, wins: 0, losses: 0, ties: 2, sp: null, avg_score: 80 }, season: null } as unknown as TeamStats;
    expect(tiles(team, true).map((t) => t.label)).toEqual(['Event Avg Points']);
    expect(forProgram(EVENT_ROWS, true).map((r) => r.label)).toEqual(['Rank', 'Event Total Points', 'Event Average Points']);
  });

  it('follows the latest match on the field, else the next one', () => {
    const matches = { current: match('q1', true), next: match('q2'), schedule: [] };
    expect(followed(matches)?.key).toBe('q1');
    expect(followed({ ...matches, current: null })?.key).toBe('q2');
    expect(matchStatus(matches.next, matches)).toBe('Up next');
    expect(matchStatus(matches.current, matches)).toBe('Played');
  });
});
