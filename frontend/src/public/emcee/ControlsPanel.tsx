/** Match controls for the timer's field set. Needs a signed-in user with `tm:control`. */
import { useEffect, useState, type ReactNode } from 'react';
import { useCallIntegrationService } from '../../api/integrations';
import { AUDIENCE_DISPLAY_MODES } from '../../lib/audienceDisplays';
import { useControls, type Emcee } from './api';

const CONFIRM_MS = 4000;

export function ControlsPanel({ emcee, hideButton }: { emcee: Emcee; hideButton: ReactNode }) {
  const { data } = useControls(emcee);
  const call = useCallIntegrationService();
  const [display, setDisplay] = useState('');
  const [armed, setArmed] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const entityId = data?.tm_entity_id ?? '';
  const off = !data?.can_control || !entityId || call.isPending;
  const current = data?.audience ?? '';

  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), CONFIRM_MS);
    return () => clearTimeout(t);
  }, [armed]);

  const fire = (service: string, label: string, body?: Record<string, unknown>) => {
    setArmed(null);
    setNotice(null);
    call.mutate(
      { entityId, service, data: body },
      {
        onSuccess: () => setNotice({ error: false, text: `${label} sent` }),
        onError: (e) => setNotice({ error: true, text: e instanceof Error ? e.message : 'Something went wrong' }),
      },
    );
  };
  const button = (service: string, label: string, extra = '', confirm = false) => (
    <button
      type="button"
      className={`btn ${extra}${armed === service ? ' armed' : ''}`}
      disabled={off}
      onClick={() => (confirm && armed !== service ? setArmed(service) : fire(service, label))}
    >
      {armed === service ? `Tap again: ${label.toLowerCase()}` : label}
    </button>
  );

  return (
    <section className="panel controls-panel" aria-label="Match controls">
      <div className="panel-head">
        <h2>Match controls</h2>
        {hideButton}
      </div>
      {data && !data.can_control ? (
        <p className="hint">
          {data.signed_in ? 'Your role cannot control matches (needs tm:control).' : (
            <><a href="/auth/login">Sign in</a> on this device, then reopen this link, to control matches.</>
          )}
        </p>
      ) : null}
      {data && !entityId ? <p className="hint">No Tournament Manager serves this field set.</p> : null}
      {notice ? <p className={notice.error ? 'error' : 'hint'} role="alert">{notice.text}</p> : null}
      <div className="control-grid">
        {button('start_match', 'Start match', 'primary')}
        {button('end_early', 'End early')}
        {button('abort', 'Abort', 'danger', true)}
        {button('reset', 'Reset', '', true)}
        {button('queue_prev_match', 'Queue previous')}
        {button('queue_next_match', 'Queue next')}
      </div>
      <div className="audience">
        <span className="dim">Audience display: {current || 'unknown'}</span>
        <select aria-label="Audience display" value={display || current} disabled={off} onChange={(e) => setDisplay(e.target.value)}>
          <option value="">Choose…</option>
          {current && !(AUDIENCE_DISPLAY_MODES as readonly string[]).includes(current) ? <option value={current}>{current}</option> : null}
          {AUDIENCE_DISPLAY_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <button type="button" className="btn small" disabled={off || !display || display === current} onClick={() => { fire('set_audience_display', 'Audience display', { display }); setDisplay(''); }}>Set</button>
      </div>
    </section>
  );
}
