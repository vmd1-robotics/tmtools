/** Team stats for the matches of this field set, plus a lookup for any team. */
import { useEffect, useState, type ReactNode } from 'react';
import { BarChart3, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, GitCompareArrows, Megaphone, RefreshCw, Search, X } from 'lucide-react';
import '@fontsource/barlow-condensed/700-italic.css';
import '@fontsource/barlow-condensed/800-italic.css';
import '@fontsource-variable/geist';
import {
  useRefreshAll, useTeamList, useTeamStats, useUpdateStats,
  type Emcee, type EmceeMatch, type EmceeMatches, type EmceeMessage, type TeamStats,
} from '../api';
import { EVENT_ROWS, SEASON_ROWS, ago, best, followed, forProgram, matchStatus, num, pct, tiles, wlt } from './model';
import './stats.css';

type Query = ReturnType<typeof useTeamStats>[number];
type Dialog = { kind: 'team'; number: string } | { kind: 'compare' } | { kind: 'messages' } | null;

const BROWSE_MS = 30_000;
const roundName = (m: EmceeMatch): string => (m.round === 'QUAL' ? 'Qualification' : m.round === 'PRACTICE' ? 'Practice' : 'Elimination');
const short = (m: EmceeMatch): string => (m.round === 'QUAL' ? `Q${m.number}` : m.label);
const problemText = (t: TeamStats): string | null =>
  t.problem === 'no_token' ? 'Season stats need a VEX Events API token.' : t.problem === 'unavailable' ? 'VEX Events could not be reached.' : null;
const place = (t: TeamStats) =>
  t.organisation || t.location ? (
    <p className="es-org">
      {t.organisation ? <span>{t.organisation}</span> : null}
      {t.organisation && t.location ? ' · ' : ''}
      {t.location}
    </p>
  ) : null;

function Modal({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="es-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`es-dialog${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <button type="button" className="es-close" aria-label="Close" autoFocus onClick={onClose}>
          <X size={16} />
        </button>
        {children}
      </div>
    </div>
  );
}

function TeamCard({ number, query, alliance, onOpen }: { number: string; query: Query | undefined; alliance: 'red' | 'blue' | 'neutral'; onOpen: () => void }) {
  const iq = alliance === 'neutral';
  const team = query?.data;
  return (
    <button type="button" className="es-card" aria-label={`Team ${number} statistics`} onClick={onOpen}>
      <span className={`es-card-head ${alliance}`}>
        <span className="es-number">{number}</span>
        <span className="es-name">{team?.team_name}</span>
        {team?.event?.rank != null ? <span className="es-rank">Rank {team.event.rank}</span> : null}
      </span>
      <span className="es-card-body">
        {team ? place(team) : null}
        {!team ? <span className="es-note">{query?.isError ? 'No statistics found.' : 'Loading…'}</span> : null}
        {team ? (
          <span className="es-tiles">
            {tiles(team, iq).map((t) => (
              <span key={t.label} className={`es-tile${t.season ? ' season' : ''}`}>
                {t.season ? <span className="es-season">Season</span> : null}
                <span className="es-label">{t.label}</span>
                <span className="es-value">{t.value}</span>
              </span>
            ))}
          </span>
        ) : null}
        {team && !tiles(team, iq).length ? <span className="es-note">No statistics yet.</span> : null}
        {team && problemText(team) ? <span className="es-note">{problemText(team)}</span> : null}
      </span>
    </button>
  );
}

const Item = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
  <div>
    <dt>{label}</dt>
    <dd>
      {value}
      {sub ? <small>{sub}</small> : null}
    </dd>
  </div>
);

function TeamDetail({ emcee, number, iq, onClose }: { emcee: Emcee; number: string; iq: boolean; onClose: () => void }) {
  const [query] = useTeamStats(emcee, [number]);
  const t = query.data;
  const e = t?.event;
  const s = t?.season;
  const awards = new Map<string, number>();
  s?.awards.forEach((a) => awards.set(a.title.replace(/\s*\(.*\)$/, ''), (awards.get(a.title.replace(/\s*\(.*\)$/, '')) ?? 0) + 1));
  const form = t?.recent.length ? t.recent : (s?.recent ?? []);
  return (
    <Modal title={`Team ${number}${t?.team_name ? ` - ${t.team_name}` : ''}`} onClose={onClose}>
      {!t ? <p className="es-note">{query.isError ? `Nothing is known about team ${number}.` : 'Loading…'}</p> : null}
      {t ? (
        <>
          {place(t)}
          {t.robot_name || t.pit_location ? (
            <p className="es-org">{[t.robot_name && `Robot: ${t.robot_name}`, t.pit_location && `Pit: ${t.pit_location}`].filter(Boolean).join(' · ')}</p>
          ) : null}
          {problemText(t) ? <p className="es-note">{problemText(t)}</p> : null}
          <section className="es-box">
            <h3>Event Statistics</h3>
            {e ? (
              <dl className="es-grid three">
                <Item label="Qualification Rank" value={e.rank === null ? '—' : `#${e.rank}`} />
                {iq ? null : <Item label="Wins" value={num(e.wins)} />}
                {iq ? null : <Item label="Losses" value={num(e.losses)} />}
                {iq ? null : <Item label="Ties" value={num(e.ties)} />}
                {iq ? null : <Item label="Win Points (WP)" value={num(e.wp)} />}
                {iq ? null : <Item label="Autonomous Points (AP)" value={num(e.ap)} />}
                {iq ? null : <Item label="Strength of Schedule (SP)" value={num(e.sp)} />}
                {iq ? null : <Item label="Event Autonomous Win %" value={pct(e.auto_win_pct)} />}
                <Item label="Event Average Points" value={num(e.avg_score)} />
                {iq ? null : <Item label="Event AWPs" value={num(e.awps)} />}
                <Item label="Event Total Points Scored" value={num(e.total_points)} />
                <Item label="Event High Score" value={num(e.high_score)} />
                {e.skills ? <Item label="Skills Rank" value={e.skills.rank === null ? '—' : `#${e.skills.rank}`} sub={`Score ${num(e.skills.total)}`} /> : null}
              </dl>
            ) : (
              <p className="es-note">Not at this event.</p>
            )}
          </section>
          <section className="es-box">
            <h3>Season Statistics</h3>
            {s ? (
              <dl className="es-grid four">
                {iq ? null : <Item label="Qual Record" value={wlt(s)} />}
                {iq ? null : <Item label="Match Record" value={s.match_record ? wlt(s.match_record) : '—'} sub={s.elim_record ? `Elims ${wlt(s.elim_record)}` : undefined} />}
                {iq ? null : <Item label="Qual Win %" value={pct(s.win_pct)} />}
                {iq ? null : <Item label="Autonomous Win %" value={pct(s.auto_win_pct)} />}
                <Item label="Avg Points Scored" value={num(s.avg_scored ?? s.avg_score)} />
                {iq ? null : <Item label="Avg Points Conceded" value={num(s.avg_conceded)} />}
                {iq ? null : <Item label="Avg Point Margin" value={num(s.avg_margin)} />}
                <Item label="Average Qual Rank (AQR)" value={num(s.avg_qual_rank)} />
                <Item label="Number of Events" value={num(s.events)} />
                <Item label="Average High Score" value={num(s.avg_high_score)} />
                <Item label="Season-High Score" value={num(s.high_score)} />
                <Item label="Skills Rank" value={s.skills_rank === null ? '—' : `#${s.skills_rank}`} />
              </dl>
            ) : (
              <p className="es-note">No season data.</p>
            )}
          </section>
          {form.length ? (
            <section className="es-box">
              <h3>Recent Form</h3>
              <div className="es-form">
                <div>
                  <span className="es-muted">Last {form.length} Matches</span>
                  {iq ? null : <span className="es-dots">
                    {form.map((m, i) => <span key={i} className={`es-dot ${m.result}`}>{m.result}</span>)}
                  </span>}
                </div>
                <div>
                  <span className="es-muted">Average Points (Last {form.length})</span>
                  <strong>{(form.reduce((a, m) => a + m.score, 0) / form.length).toFixed(1)}</strong>
                </div>
              </div>
              {t.recent.length ? (
                <ul className="es-recent">
                  {t.recent.map((m) => (
                    <li key={m.label}>
                      <span>{m.label}</span>
                      {iq ? null : <span className={`es-side ${m.alliance}`}>{m.alliance}</span>}
                      <span>{iq ? m.score : `${m.score} – ${m.against}`}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
          {awards.size ? (
            <section className="es-box">
              <h3>Notable Awards</h3>
              <table className="es-awards">
                <tbody>
                  {[...awards].map(([title, count]) => (
                    <tr key={title}><td>{title}</td><td>{count}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}

function Compare({ match, iq, teams, queries, onUpdate, updating, onClose }: {
  iq: boolean; match: EmceeMatch; teams: string[]; queries: Query[]; onUpdate: () => void; updating: boolean; onClose: () => void;
}) {
  const [tab, setTab] = useState<'event' | 'season'>('event');
  const rows = forProgram(tab === 'event' ? EVENT_ROWS : SEASON_ROWS, iq);
  return (
    <Modal title={`Compare teams in Match ${short(match)}`} onClose={onClose} wide>
      <button type="button" className="es-wide" disabled={updating} onClick={onUpdate}>
        <BarChart3 size={16} /> {updating ? 'Updating…' : 'Update season data'}
      </button>
      <div className="es-tabs" role="tablist">
        {(['event', 'season'] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {k} data
          </button>
        ))}
      </div>
      <div className="es-table">
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              {teams.map((n) => <th key={n} className={iq ? '' : match.red.includes(n) ? 'red' : 'blue'}>{n}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const top = best(queries.map((q) => (q.data ? r.value(q.data) : null)), r.lowerWins);
              return (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  {queries.map((q, i) => <td key={teams[i]} className={top.has(i) ? 'best' : ''}>{q.data ? r.text(q.data) : '—'}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

function MatchPicker({ schedule, selected, onPick }: { schedule: EmceeMatch[]; selected: EmceeMatch | null; onPick: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="es-picker" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button type="button" className="es-btn es-select" aria-haspopup="listbox" aria-expanded={open} aria-label="Match" disabled={!schedule.length} onClick={() => setOpen(!open)}>
        {selected ? (
          <span>{short(selected)} <span className="es-muted">({roundName(selected)})</span></span>
        ) : (
          <span className="es-muted">No matches</span>
        )}
        <ChevronDown size={16} />
      </button>
      {open ? (
        <ul role="listbox" ref={(el) => el?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })}>
          {schedule.map((m) => (
            <li key={m.key} role="presentation">
              <button type="button" role="option" aria-selected={m.key === selected?.key} onClick={() => { onPick(m.key); setOpen(false); }}>
                <span><span className={m.played ? 'es-played' : ''}>{short(m)}</span> <span className="es-muted">({roundName(m)})</span></span>
                {m.key === selected?.key ? <Check size={16} /> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The match picker and score, top right of the page. What is picked here drives the stats. */
export function MatchSelector({ matches, selected, onPick }: {
  matches: EmceeMatches | undefined; selected: EmceeMatch | null; onPick: (key: string | null) => void;
}) {
  const schedule = matches?.schedule ?? [];
  const index = selected ? schedule.findIndex((m) => m.key === selected.key) : -1;
  const status = selected && matches ? matchStatus(selected, matches) : null;
  const step = (by: number) => schedule[index + by] && onPick(schedule[index + by].key);
  const [red, blue] = selected?.score ?? ['–', '–'];
  const iq = matches?.program === 'VIQRC';
  const shared = selected?.score ? Math.max(...selected.score) : '–';

  return (
    <div className="es es-selector" role="group" aria-label="Match">
      <div className="es-bar">
        {status ? <span className={`es-status ${status.replace(' ', '-').toLowerCase()}`}>{status}</span> : null}
        <span className="es-score" aria-label={!selected?.score ? 'No score yet' : iq ? `Score: ${shared}` : `Score: red ${red}, blue ${blue}`}>
          {iq ? <b className="neutral">{shared}</b> : (
            <>
              <b className="red">{red}</b>
              <b className="blue">{blue}</b>
            </>
          )}
        </span>
        <button type="button" className="es-btn square" aria-label="Previous match" disabled={index <= 0} onClick={() => step(-1)}><ChevronLeft size={16} /></button>
        <MatchPicker schedule={schedule} selected={selected} onPick={onPick} />
        <button type="button" className="es-btn square" aria-label="Next match" disabled={index < 0 || index >= schedule.length - 1} onClick={() => step(1)}><ChevronRight size={16} /></button>
        <button type="button" className="es-btn square" aria-label="Jump to the current match" title="Follow the current match" onClick={() => onPick(null)}><Clock size={16} /></button>
      </div>
    </div>
  );
}

/** The match the page is showing: the latest one, unless another was picked a moment ago. */
export function useSelectedMatch(matches: EmceeMatches | undefined) {
  const [picked, setPicked] = useState<string | null>(null);
  // Looking at another match is temporary: the page goes back to the latest one when the field
  // set moves on, or after a short while.
  const followedKey = followed(matches)?.key;
  useEffect(() => setPicked(null), [followedKey]);
  useEffect(() => {
    if (picked === null) return;
    const t = setTimeout(() => setPicked(null), BROWSE_MS);
    return () => clearTimeout(t);
  }, [picked]);
  const selected = matches?.schedule.find((m) => m.key === picked) ?? followed(matches);
  return [selected, setPicked] as const;
}

export function StatsPanel({ emcee, iq, selected, messages, onAcknowledge, hideButton }: {
  iq: boolean; emcee: Emcee; selected: EmceeMatch | null; messages: EmceeMessage[]; onAcknowledge: (id: string) => void; hideButton: ReactNode;
}) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [search, setSearch] = useState<string | null>(null);
  const teams = selected ? [...selected.red, ...selected.blue] : [];
  const queries = useTeamStats(emcee, teams);
  const update = useUpdateStats(emcee);
  const refresh = useRefreshAll(emcee);
  const { data: teamList = [] } = useTeamList(emcee, search !== null);
  const unread = messages.filter((m) => !m.acknowledged_at);
  const close = () => setDialog(null);
  const find = () => {
    const number = (search ?? '').trim().split(/\s/)[0].toUpperCase();
    if (/^[0-9A-Z]{1,10}$/.test(number)) {
      setDialog({ kind: 'team', number });
      setSearch(null);
    }
  };

  return (
    <section className="es" aria-label="Team stats">
      <div className="es-bar">
        <span className="es-spacer" />
        <button type="button" className="es-btn es-announce" aria-label="Announcements" onClick={() => setDialog({ kind: 'messages' })}>
          <Megaphone size={16} /> <span>Announcements</span>
          {unread.length ? <i aria-label={`${unread.length} unread`} /> : null}
        </button>
        <button type="button" className="es-btn" aria-label="Compare" disabled={!teams.length} onClick={() => setDialog({ kind: 'compare' })}><GitCompareArrows size={16} /> <span>Compare</span></button>
        <button type="button" className="es-btn" aria-label="Refresh" onClick={() => void refresh()}><RefreshCw size={16} /> <span>Refresh</span></button>
        <button type="button" className="es-btn" aria-label="Update stats" disabled={!teams.length || update.isPending} onClick={() => update.mutate(teams)}><BarChart3 size={16} /> <span>{update.isPending ? 'Updating…' : 'Update stats'}</span></button>
        {search === null ? (
          <button type="button" className="es-btn square" aria-label="Find a team" title="Find a team" onClick={() => setSearch('')}><Search size={16} /></button>
        ) : (
          <form className="es-search" onSubmit={(e) => { e.preventDefault(); find(); }}>
            <input aria-label="Team number" placeholder="Team number" list="es-teams" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setSearch(null)} />
            <datalist id="es-teams">{teamList.map((t) => <option key={t.team_number} value={t.team_number}>{t.team_name}</option>)}</datalist>
            <button type="submit" className="es-btn">Show</button>
          </form>
        )}
        {hideButton}
      </div>
      {update.isError ? <p className="es-note" role="alert">Could not update the stats.</p> : null}
      <div className="es-body">
        {selected ? (
          <div className="es-match">
            {iq ? teams.map((n, i) => (
              <div key={n} className="es-alliance">
                <TeamCard number={n} alliance="neutral" query={queries[i]} onOpen={() => setDialog({ kind: 'team', number: n })} />
              </div>
            )) : (['red', 'blue'] as const).map((alliance) => (
              <div key={alliance} className={`es-alliance ${alliance}`} aria-label={`${alliance} alliance`} role="group">
                {selected[alliance].map((n) => (
                  <TeamCard key={n} number={n} alliance={alliance} query={queries[teams.indexOf(n)]} onOpen={() => setDialog({ kind: 'team', number: n })} />
                ))}
              </div>
            ))}
          </div>
        ) : (
          <p className="es-empty">No matches for this field set yet. Use the search button to look up a team.</p>
        )}
      </div>

      {dialog?.kind === 'team' ? <TeamDetail iq={iq} emcee={emcee} number={dialog.number} onClose={close} /> : null}
      {dialog?.kind === 'compare' && selected ? (
        <Compare iq={iq} match={selected} teams={teams} queries={queries} updating={update.isPending} onUpdate={() => update.mutate(teams)} onClose={close} />
      ) : null}
      {dialog?.kind === 'messages' ? (
        <Modal title="Announcements" onClose={close}>
          {!messages.length ? <p className="es-note">Nothing yet.</p> : null}
          {messages.map((m) => (
            <div key={m.id} className={`es-msg${m.urgent ? ' urgent' : ''}${m.acknowledged_at ? ' seen' : ''}`}>
              <p>{m.text}</p>
              <div>
                {!m.acknowledged_at ? <b>● {m.urgent ? 'Urgent' : 'New'}</b> : null}
                <span className="es-muted">{ago(m.created_at)}</span>
                <span className="es-spacer" />
                {!m.acknowledged_at ? <button type="button" onClick={() => onAcknowledge(m.id)}>Dismiss</button> : null}
              </div>
            </div>
          ))}
        </Modal>
      ) : null}
    </section>
  );
}
