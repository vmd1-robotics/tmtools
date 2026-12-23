/** Team and match figures for the demo's emcee page, derived from the made-up schedule. The
 *  "season" numbers are invented too, but deterministic. */
import { TEAMS, skills, type DemoMatch } from './data';
import { db } from './state';

export const emceeMatch = (m: DemoMatch) => ({
  key: `1:1:QUAL:1:${m.n}`,
  label: m.label,
  round: 'QUAL',
  number: m.n,
  division: '1',
  red: m.red,
  blue: m.blue,
  score: m.score,
  played: !!m.score,
  time_scheduled: m.scheduled_at,
});

const round1 = (v: number): number => Math.round(v * 10) / 10;

export function emceeTeam(number: string) {
  const i = TEAMS.findIndex((t) => t.number === number);
  if (i < 0) return null;
  const team = TEAMS[i];
  const results = db.matches.flatMap((m) => {
    const side: 'red' | 'blue' | null = m.red.includes(number) ? 'red' : m.blue.includes(number) ? 'blue' : null;
    if (!side || !m.score) return [];
    const [score, against] = side === 'red' ? m.score : [m.score[1], m.score[0]];
    return [{ label: m.label, alliance: side, score, against, result: score > against ? 'W' : score < against ? 'L' : 'T' }];
  });
  const played = results.length;
  const wins = results.filter((r) => r.result === 'W').length;
  const losses = results.filter((r) => r.result === 'L').length;
  const ties = played - wins - losses;
  const total = results.reduce((a, r) => a + r.score, 0);
  const skill = skills().find((s) => s.team === number);
  const rank = db.ranks().find((r) => r.team === number)?.rank ?? null;
  const awards = i % 4;
  const seasonWins = 8 + ((i * 7) % 12);
  const seasonLosses = 3 + ((i * 5) % 9);
  const seasonAvg = 55 + ((i * 13) % 35);
  return {
    team_number: number,
    team_name: team.name,
    organisation: team.organisation,
    location: team.location,
    robot_name: team.robot,
    pit_location: team.pit,
    in_event: true,
    event: {
      played, wins, losses, ties,
      win_pct: played ? round1((100 * wins) / played) : null,
      avg_score: played ? round1(total / played) : null,
      high_score: played ? Math.max(...results.map((r) => r.score)) : null,
      total_points: played ? total : null,
      rank,
      wp: 2 * wins + ties + (i % 3),
      ap: 12 * Math.ceil(wins / 2),
      sp: 40 + ((i * 29) % 130),
      awps: i % 3,
      auto_win_pct: played ? round1((100 * Math.ceil(wins / 2)) / played) : null,
      skills: skill ? { rank: skill.rank, total: skill.total, driver: skill.driver, programming: skill.prog } : null,
    },
    recent: results.slice(-5).reverse(),
    season: {
      events: 2 + (i % 4),
      wins: seasonWins, losses: seasonLosses, ties: i % 2,
      win_pct: round1((100 * seasonWins) / (seasonWins + seasonLosses + (i % 2))),
      avg_qual_rank: round1(3 + ((i * 11) % 140) / 10),
      avg_score: seasonAvg,
      high_score: seasonAvg + 40 + (i % 6) * 3,
      avg_high_score: seasonAvg + 28,
      ap: 12 * (4 + (i % 7)),
      auto_win_pct: round1(30 + ((i * 17) % 50)),
      skills_rank: 120 + i * 37,
      skills_driver: skill?.driver ?? null,
      skills_programming: skill?.prog ?? null,
      results: [],
      awards: Array.from({ length: awards }, (_, a) => ({ title: ['Excellence Award', 'Design Award', 'Teamwork Champion Award'][a], event: 'Demo League Night' })),
      match_record: { wins: seasonWins + (i % 3), losses: seasonLosses + 1, ties: i % 2 },
      elim_record: { wins: i % 3, losses: 1, ties: 0 },
      avg_scored: seasonAvg,
      avg_conceded: round1(seasonAvg - 6 + (i % 5) * 2.5),
      avg_margin: round1(6 - (i % 5) * 2.5),
      recent: [],
    },
    problem: null,
  };
}
