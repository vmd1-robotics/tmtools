/** The emcee page's timer, messages, instant replay and agenda panels. */
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, Square } from 'lucide-react';
import { formatClock, renderMarkdown } from '../../lib/miniMarkdown';
import { DEFAULT_SETUP, MARK_LENGTHS, SPEEDS, loadSetup, momentPlayable, recordingLabel, saveSetup, type DeskSetup } from '../../lib/analysis';
import { useCallIntegrationService, useIntegrations, useIntegrationState } from '../../api/integrations';
import { useEmceeAgenda, useReplay, useReplayActions, type Emcee, type EmceeMessage, type ReplayRecording } from './api';
import type { AgendaItem } from '../../types/api';

export interface TimerPayload {
  phase?: string;
  remaining?: number;
  elapsed?: number;
}
export interface Cue {
  content: string;
}

const PHASES: Record<string, string> = { idle: 'Idle', countdown: 'Countdown', match_running: 'Match Running', match_complete: 'Match Complete' };
const errorText = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong');

export function TimerPanel({ timer, matchTitle, highPotential, startDisabled, startError, onStart, hideButton }: {
  timer: TimerPayload | null;
  matchTitle: string;
  highPotential: boolean;
  startDisabled: boolean;
  startError: string;
  onStart: () => void;
  hideButton: ReactNode;
}) {
  const phase = timer?.phase || 'idle';
  const remaining = timer?.remaining ?? 0;
  const clockClass = phase === 'countdown' ? (remaining <= 3 ? 'danger' : remaining <= 10 ? 'warning' : '') : phase === 'match_running' ? 'running' : '';
  return (
    <section className="panel timer-panel" aria-label="Timer">
      <div className="timer-head">
        <span className="phase">{PHASES[phase] || phase}</span>
        <span className="match-title">{matchTitle}</span>
        {hideButton}
      </div>
      {highPotential ? <div className="match-flag">⚡ High-potential match</div> : null}
      <div className="timer-body">
        <div className={`clock ${clockClass}`}>{timer ? formatClock(phase === 'countdown' ? timer.remaining : timer.elapsed) : '--:--'}</div>
        <button type="button" className="btn primary start" disabled={startDisabled} onClick={onStart}>
          Start Countdown
        </button>
      </div>
      <div className="error" role="alert">{startError}</div>
    </section>
  );
}

const timeOf = (iso: string): string => {
  // The server stores naive UTC.
  const d = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export function MessagesPanel({ messages, onAcknowledge, active, next, hideButton }: {
  messages: EmceeMessage[];
  onAcknowledge: (id: string) => void;
  active: Cue | null;
  next: Cue | null;
  hideButton: ReactNode;
}) {
  const unread = messages.filter((m) => !m.acknowledged_at).length;
  return (
    <section className="panel messages-panel" aria-label="Messages">
      <div className="panel-head">
        <h2>Messages</h2>
        {unread ? <span className="count">{unread} new</span> : null}
        {hideButton}
      </div>
      <div className="scroll">
        {messages.length === 0 ? <p className="dim">No messages yet.</p> : null}
        <ul className="message-list">
          {messages.map((m) => (
            <li key={m.id} className={`message${m.urgent ? ' urgent' : ''}${m.acknowledged_at ? ' seen' : ''}`}>
              <div className="message-text">{m.text}</div>
              <div className="message-meta">
                <span>
                  {m.urgent ? 'Urgent · ' : ''}
                  {timeOf(m.created_at)}
                  {m.created_by ? ` · ${m.created_by}` : ''}
                </span>
                {m.acknowledged_at ? <span>Seen</span> : (
                  <button type="button" className="btn small" onClick={() => onAcknowledge(m.id)}>Got it</button>
                )}
              </div>
            </li>
          ))}
        </ul>
        <div className="script">
          <div className="label">Script</div>
          <div className="active-cue" dangerouslySetInnerHTML={{ __html: active ? renderMarkdown(active.content) : 'Waiting for cues…' }} />
          {next ? (
            <>
              <div className="label">Next</div>
              <div className="next-cue" dangerouslySetInnerHTML={{ __html: renderMarkdown(next.content) }} />
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export function ReplayPanel({ emcee, hideButton }: { emcee: Emcee; hideButton: ReactNode }) {
  const [setup, setSetup] = useState<DeskSetup>(() => loadSetup());
  const [allFields, setAllFields] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [speed, setSpeed] = useState(0.5);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [returnScene, setReturnScene] = useState<string | null>(null);
  const { data } = useReplay(emcee, setup.replayId, allFields);
  const { play, control, mark } = useReplayActions(emcee, setup.replayId);

  // OBS switching needs the video permission; without it the video desk puts the replay scene on air.
  const video = !!data?.can_switch_video;
  const { data: integrations = [] } = useIntegrations(video);
  const obsList = integrations.filter((i) => i.domain === 'obs');
  const obsEntity = video ? setup.obsEntity || (obsList.length === 1 ? obsList[0].entity_id : '') : '';
  const { data: obsState } = useIntegrationState(obsEntity || null);
  const onAir = typeof obsState?.state?.current_scene === 'string' ? (obsState.state.current_scene as string) : null;
  const callService = useCallIntegrationService();

  const recordings = data?.recordings ?? [];
  const live = recordings.find((r) => r.status === 'RECORDING') ?? null;
  const recording: ReplayRecording | null = recordings.find((r) => r.id === picked) ?? live ?? recordings[0] ?? null;
  const index = recording ? recordings.indexOf(recording) : -1;
  const can = !!data?.can_control;
  const player = data?.player;

  const fail = (e: unknown) => setNotice({ error: true, text: errorText(e) });
  const update = (patch: Partial<DeskSetup>) => {
    const next = { ...setup, ...patch };
    setSetup(next);
    saveSetup(next);
  };
  const switchScene = (scene: string) =>
    callService.mutate(
      { entityId: obsEntity, service: 'switch_scene', data: { scene_name: scene } },
      { onError: (e) => fail(new Error(`Could not switch OBS to "${scene}": ${errorText(e)}`)) },
    );
  const send = (kind: 'moment' | 'recording', id: string) => {
    setNotice(null);
    play.mutate(
      { kind, id, rate: speed },
      {
        onSuccess: () => {
          if (obsEntity && setup.replayScene) {
            if (onAir && onAir !== setup.replayScene) setReturnScene(onAir);
            switchScene(setup.replayScene);
          }
        },
        onError: fail,
      },
    );
  };
  const back = () => {
    setNotice(null);
    control.mutate({ action: 'stop' }, { onError: fail });
    const target = returnScene ?? (setup.programScene || null);
    if (obsEntity && target) {
      switchScene(target);
      setReturnScene(null);
    }
  };
  const act = (action: 'pause' | 'resume' | 'restart') => control.mutate({ action }, { onError: fail });

  return (
    <section className="panel replay-panel" aria-label="Instant replay">
      <div className="panel-head">
        <h2>Instant replay</h2>
        <span className={`status${player?.playing ? ' on' : ''}`}>
          {player?.playing ? `${player.paused ? 'Paused' : 'Playing'} ${player.label ?? ''} · ${player.rate ?? 1}×` : data && !data.agent_connected ? 'Capture agent offline' : 'Nothing playing'}
        </span>
        {hideButton}
      </div>
      <div className="scroll">
        {data && !can ? (
          <p className="hint">
            {data.signed_in ? 'Your role cannot control replays (needs prompter:control).' : (
              <><a href="/auth/login">Sign in</a> on this device, then reopen this link, to control replays.</>
            )}
          </p>
        ) : null}
        {notice ? <p className={notice.error ? 'error' : 'hint'} role="alert">{notice.text}</p> : null}
        <div className="marks">
          {MARK_LENGTHS.map((s) => (
            <button
              key={s}
              type="button"
              className="btn mark"
              aria-label={`Cut last ${s} seconds`}
              disabled={!can || !live || mark.isPending}
              onClick={() =>
                mark.mutate({ length_s: s, all_fields: allFields }, { onSuccess: () => setNotice({ error: false, text: `Saved the last ${s} seconds` }), onError: fail })
              }
            >
              <strong>{s} s</strong>
              <span>Cut last {s} s</span>
            </button>
          ))}
        </div>
        <div className="transport">
          <button type="button" className="btn" disabled={!can || !player?.playing} onClick={() => act(player?.paused ? 'resume' : 'pause')}>
            {player?.paused ? <><Play size={16} /> Resume</> : <><Pause size={16} /> Pause</>}
          </button>
          <button type="button" className="btn" disabled={!can || !player?.playing} onClick={() => act('restart')}>
            <RotateCcw size={16} /> Restart
          </button>
          <button type="button" className="btn primary" disabled={!can} onClick={back}>
            <Square size={14} /> Back to program
          </button>
          <div className="speeds" role="group" aria-label="Replay speed">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                className={`btn small${speed === s ? ' selected' : ''}`}
                aria-pressed={speed === s}
                onClick={() => {
                  setSpeed(s);
                  if (player?.playing && can) control.mutate({ action: 'rate', value: s }, { onError: fail });
                }}
              >
                {s}×
              </button>
            ))}
          </div>
        </div>
        {recording ? (
          <>
            <div className="picker">
              <button type="button" className="btn icon" aria-label="Older recording" disabled={index >= recordings.length - 1} onClick={() => setPicked(recordings[index + 1].id)}>
                <ChevronLeft size={16} />
              </button>
              <span>
                {recordingLabel(recording)}
                {recording.status === 'RECORDING' ? <span className="rec"> ● Recording</span> : null}
                <span className="dim"> {recording.teams.join(' · ')}</span>
              </span>
              <button type="button" className="btn icon" aria-label="Newer recording" disabled={index <= 0} onClick={() => setPicked(index <= 1 ? null : recordings[index - 1].id)}>
                <ChevronRight size={16} />
              </button>
            </div>
            <ul className="moments">
              {recording.moments.map((m) => (
                <li key={m.id}>
                  <span>Moment {m.number} <span className="dim">{m.length_s} s{momentPlayable(m.status) ? '' : m.status === 'ERROR' ? ' · failed' : ' · uploading…'}</span></span>
                  <button type="button" className="btn small" aria-label={`Send moment ${m.number} to program`} disabled={!can || !momentPlayable(m.status) || play.isPending} onClick={() => send('moment', m.id)}>
                    <Play size={14} /> Replay
                  </button>
                </li>
              ))}
              <li>
                <span>Full match <span className="dim">{recording.status === 'READY' ? '' : 'not uploaded yet'}</span></span>
                <button type="button" className="btn small" aria-label="Send full match to program" disabled={!can || recording.status !== 'READY' || play.isPending} onClick={() => send('recording', recording.id)}>
                  <Play size={14} /> Replay
                </button>
              </li>
            </ul>
          </>
        ) : (
          <p className="dim">{data?.scoped ? 'No recordings from this field set yet.' : 'No recordings yet.'}</p>
        )}
        <details className="setup">
          <summary>Replay setup</summary>
          {data?.scoped || allFields ? (
            <label className="check">
              <input type="checkbox" checked={allFields} onChange={(e) => setAllFields(e.target.checked)} /> Show all field sets
            </label>
          ) : null}
          <label>Replay player id
            <input value={setup.replayId} onChange={(e) => update({ replayId: e.target.value.replace(/[^A-Za-z0-9._-]/g, '') || DEFAULT_SETUP.replayId })} />
          </label>
          {video ? (
            <>
              <label>OBS instance
                <select value={obsEntity} onChange={(e) => update({ obsEntity: e.target.value })}>
                  <option value="">None</option>
                  {obsList.map((i) => <option key={i.entity_id} value={i.entity_id}>{i.display_name}</option>)}
                </select>
              </label>
              <label>Replay scene
                <input value={setup.replayScene} onChange={(e) => update({ replayScene: e.target.value })} />
              </label>
              <label>Fallback program scene
                <input value={setup.programScene} onChange={(e) => update({ programScene: e.target.value })} />
              </label>
            </>
          ) : (
            <p className="dim">Replays go to the replay player page; OBS scenes are switched by the video desk.</p>
          )}
        </details>
      </div>
    </section>
  );
}

const AGENDA_KEY = 'emcee-agenda-collapsed';
const readCollapsed = (): boolean => {
  try {
    const stored = window.localStorage.getItem(AGENDA_KEY);
    return stored === null ? window.innerWidth < 1100 : stored === '1';
  } catch {
    return false;
  }
};

/** The item on now: started, and not yet over (its end, else the next item's start). */
export function currentItem(items: AgendaItem[], hhmm: string): string | null {
  const sorted = [...items].sort((a, b) => a.start_time.localeCompare(b.start_time));
  for (let i = sorted.length - 1; i >= 0; i--) {
    const item = sorted[i];
    if (item.start_time > hhmm) continue;
    const end = item.end_time ?? sorted[i + 1]?.start_time ?? '24:00';
    return hhmm < end ? item.id : null;
  }
  return null;
}

export function AgendaSidebar({ emcee }: { emcee: Emcee }) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [now, setNow] = useState(() => new Date());
  const { data: items = [], isError } = useEmceeAgenda(emcee);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(AGENDA_KEY, next ? '1' : '0');
    } catch {
      /* storage unavailable: just not remembered */
    }
  };
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const groups = ([['day', 'Today'], ['finals', 'Finals']] as const)
    .map(([scope, title]) => ({ title, rows: items.filter((i) => i.scope === scope) }))
    .filter((g) => g.rows.length);

  return (
    <div role="complementary" className={`agenda${collapsed ? ' collapsed' : ''}`} aria-label="Agenda">
      <button type="button" className="agenda-toggle" aria-expanded={!collapsed} aria-label={collapsed ? 'Show agenda' : 'Hide agenda'} onClick={toggle}>
        {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
        <span>Agenda</span>
      </button>
      {collapsed ? null : (
        <div className="scroll">
          {isError ? <p className="dim">Could not load the agenda.</p> : null}
          {!isError && !groups.length ? <p className="dim">No agenda yet.</p> : null}
          {groups.map((g) => {
            const current = currentItem(g.rows, hhmm);
            return (
              <div key={g.title}>
                <h3>{g.title}</h3>
                <ol>
                  {g.rows.map((i) => (
                    <li key={i.id} className={i.id === current ? 'now' : ''} aria-current={i.id === current ? 'true' : undefined}>
                      <time>{i.start_time}{i.end_time ? `–${i.end_time}` : ''}</time>
                      <strong>{i.title}</strong>
                      {i.details ? <span>{i.details}</span> : null}
                    </li>
                  ))}
                </ol>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
