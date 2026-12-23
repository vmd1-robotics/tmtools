import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, apiFetch } from '../../lib/http';
import { usePageChrome } from '../usePageChrome';
import { usePublicSocket } from '../usePublicSocket';
import { useAcknowledge, useMatches, useMessages, type Emcee } from './api';
import { AgendaSidebar, MessagesPanel, ReplayPanel, TimerPanel, type Cue, type TimerPayload } from './panels';
import { MatchSelector, StatsPanel, useSelectedMatch } from './stats/StatsPanel';
import { ControlsPanel } from './ControlsPanel';
import { Hideable } from './Hideable';
import { followed } from './stats/model';
import './emcee.css';

/**
 * The emcee page (`/prompter/{entity_id}?token=...`, the URL the teleprompter has always had):
 * timer, messages and script, team stats and instant replay for one field set, with the agenda
 * in a sidebar. The token is checked up front so a stale link fails loudly; the WebSocket
 * re-validates it at upgrade time.
 */
export function EmceePage() {
  const { entityId = '' } = useParams();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [link, setLink] = useState<{ error: string } | { name: string } | null>(null);

  usePageChrome({
    title: 'TMTools Emcee',
    body: { background: '#000' },
    meta: { viewport: 'width=device-width, initial-scale=1.0' },
  });

  useEffect(() => {
    let live = true;
    apiFetch<{ display_name: string }>(`/api/v1/public/prompter/${encodeURIComponent(entityId)}`, { query: { token } })
      .then((r) => live && setLink({ name: r.display_name }))
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 403) setLink({ error: 'Invalid or expired teleprompter token' });
        else if (e instanceof ApiError && e.status === 404) setLink({ error: 'Unknown teleprompter' });
        else setLink({ name: '' });
      });
    return () => {
      live = false;
    };
  }, [entityId, token]);

  if (!link) return <div className="emcee-page" />;
  if ('error' in link) return <div className="emcee-page"><div className="gate" role="alert">{link.error}</div></div>;
  return <Emcee key={entityId} emcee={{ entityId, token }} name={link.name} />;
}

function Emcee({ emcee, name }: { emcee: Emcee; name: string }) {
  const qc = useQueryClient();
  const [timer, setTimer] = useState<TimerPayload | null>(null);
  const [active, setActive] = useState<Cue | null>(null);
  const [nextCue, setNextCue] = useState<Cue | null>(null);
  const [flagged, setFlagged] = useState<string | null>(null);
  const [startError, setStartError] = useState('');
  const [starting, setStarting] = useState(false);
  const { data: matches } = useMatches(emcee);
  const { data: messages = [] } = useMessages(emcee);
  const acknowledge = useAcknowledge(emcee);
  const [selected, pick] = useSelectedMatch(matches);

  const onMessage = useCallback((raw: unknown) => {
    const msg = raw as { type?: string; payload?: Record<string, unknown> } | null;
    if (!msg || typeof msg !== 'object') return;
    const payload = (msg.payload || msg) as Record<string, unknown>;
    switch (msg.type) {
      case 'error': {
        // The server refused the last request (e.g. start_countdown without prompter:control).
        let detail = (msg.payload && ((msg.payload.detail as string) || (msg.payload.error as string))) || 'The server refused the request';
        if (msg.payload && msg.payload.error === 'forbidden') {
          detail += '. Sign in to the admin UI on this device with a prompter:control role, then reload.';
        }
        setStartError(detail);
        setStarting(false);
        break;
      }
      case 'timer_state':
      case 'timer_started':
      case 'timer_milestone':
      case 'timer_finished':
      case 'timer_stopped':
        setTimer(payload as TimerPayload);
        setStarting(false);
        break;
      case 'cues':
        setActive((payload.active as Cue) || null);
        setNextCue((payload.next as Cue) || null);
        break;
      case 'upcoming_match':
      case 'match_prediction':
        setFlagged(payload.high_potential ? String(payload.matchNum) : null);
        void qc.invalidateQueries({ queryKey: ['emcee', emcee.entityId, emcee.token, 'matches'] });
        break;
      case 'emcee_message':
        void qc.invalidateQueries({ queryKey: ['emcee', emcee.entityId, emcee.token, 'messages'] });
        break;
      default:
        break; // forward-compatible: ignore unknown message types
    }
  }, [qc, emcee.entityId, emcee.token]);

  const qs = emcee.token ? `?token=${encodeURIComponent(emcee.token)}` : '';
  const { status, send } = usePublicSocket(`/ws/prompter/${encodeURIComponent(emcee.entityId)}${qs}`, onMessage);

  const phase = timer?.phase || 'idle';
  const shown = followed(matches);
  const title = shown ? `${shown.key === matches?.next?.key ? 'Next: ' : ''}${shown.label}` : 'No match queued';

  return (
    <div className="emcee-page">
      {status === 'reconnecting' ? <div className="banner">Reconnecting…</div> : null}
      <AgendaSidebar emcee={emcee} />
      <main aria-label={name || 'Emcee'}>
        <div className="column left">
          <Hideable id="timer" title="Timer">
            {(hideButton) => (
              <TimerPanel
                hideButton={hideButton}
                timer={timer}
                matchTitle={[name, title].filter(Boolean).join(' · ')}
                highPotential={!!shown && flagged === String(shown.number)}
                startDisabled={starting || phase === 'countdown' || phase === 'match_running'}
                startError={startError}
                onStart={() => {
                  if (!send({ type: 'start_countdown', entity_id: emcee.entityId })) return;
                  setStarting(true);
                  setStartError('');
                }}
              />
            )}
          </Hideable>
          <Hideable id="messages" title="Messages">
            {(hideButton) => <MessagesPanel hideButton={hideButton} messages={messages} onAcknowledge={(id) => acknowledge.mutate(id)} active={active} next={nextCue} />}
          </Hideable>
          <Hideable id="replay" title="Instant replay">
            {(hideButton) => <ReplayPanel hideButton={hideButton} emcee={emcee} />}
          </Hideable>
        </div>
        <div className="column right">
          <MatchSelector matches={matches} selected={selected} onPick={pick} />
          <Hideable id="controls" title="Match controls">
            {(hideButton) => <ControlsPanel hideButton={hideButton} emcee={emcee} />}
          </Hideable>
          <Hideable id="stats" title="Team stats">
            {(hideButton) => <StatsPanel hideButton={hideButton} emcee={emcee} iq={matches?.program === 'VIQRC'} selected={selected} messages={messages} onAcknowledge={(id) => acknowledge.mutate(id)} />}
          </Hideable>
        </div>
      </main>
    </div>
  );
}
