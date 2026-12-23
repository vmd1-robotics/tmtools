import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ControlsPanel } from './ControlsPanel';
import { Hideable } from './Hideable';
import type { EmceeControls } from './api';

const mutate = vi.fn();
let controls: EmceeControls;
vi.mock('../../api/integrations', () => ({ useCallIntegrationService: () => ({ mutate, isPending: false }) }));
vi.mock('./api', () => ({ useControls: () => ({ data: controls }) }));

const panel = () => render(<ControlsPanel emcee={{ entityId: 'timer.a', token: 't' }} hideButton={null} />);
const services = () => mutate.mock.calls.map((c) => c[0].service);

beforeEach(() => {
  mutate.mockClear();
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  controls = { tm_entity_id: 'vex_tm.a', audience: 'IN_MATCH', signed_in: true, can_control: true };
});

describe('Hideable', () => {
  it('hides and shows its card, and remembers the choice', () => {
    const card = () => render(<Hideable id="x" title="Messages">{(hide) => <div>{hide}body</div>}</Hideable>);
    const first = card();
    fireEvent.click(screen.getByRole('button', { name: 'Hide messages' }));
    expect(screen.getByText('body')).not.toBeVisible();
    first.unmount();

    card();
    expect(screen.getByText('body')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Show messages' }));
    expect(screen.getByText('body')).toBeVisible();
  });
});

describe('ControlsPanel', () => {
  it('sends commands to the field set TM, asking twice before abort and reset', () => {
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Start match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Abort' }));
    expect(services()).toEqual(['start_match']);
    fireEvent.click(screen.getByRole('button', { name: 'Tap again: abort' }));
    expect(services()).toEqual(['start_match', 'abort']);
    expect(mutate.mock.calls[0][0].entityId).toBe('vex_tm.a');
    fireEvent.click(screen.getByRole('button', { name: 'Show match results' }));
    expect(mutate.mock.calls[2][0]).toMatchObject({ service: 'set_audience_display', data: { display: 'RESULTS' } });
  });

  it('is read-only without a sign-in', () => {
    controls = { ...controls, signed_in: false, can_control: false };
    panel();
    expect(screen.getByRole('button', { name: 'Start match' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
  });
});
