import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EmceeMessagesPanel } from './EmceeMessagesPanel';

const send = vi.fn();
vi.mock('../../api/emceeMessages', () => ({
  useEmceeMessages: () => [{ id: '1', timer_entity_id: 'timer.a', text: 'Stall', urgent: true, created_by: 'sam', created_at: '2027-01-01T10:00:00', acknowledged_at: null }],
  useSendEmceeMessage: () => ({ mutate: send, isPending: false }),
  useDeleteEmceeMessage: () => ({ mutate: vi.fn() }),
}));
vi.mock('../../hooks/usePermission', () => ({ usePermission: () => true }));

const timers = ['timer.a', 'timer.b'].map((entity_id, i) => ({
  entity_id, display_name: `Field ${i + 1}`, field_set_id: i + 1, field_id: 1, duration_s: 60, tags: [], prompter_token: 't', id: entity_id, enabled: true, created_at: '', updated_at: '',
}));

describe('EmceeMessagesPanel', () => {
  it('sends to every emcee by default, or to the chosen one', async () => {
    const user = userEvent.setup();
    render(<EmceeMessagesPanel timers={timers} />);
    expect(screen.getByText('Not seen')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Message'), ' Lunch at 12 ');
    await user.click(screen.getByRole('button', { name: /Send/ }));
    expect(send).toHaveBeenLastCalledWith({ entityIds: ['timer.a', 'timer.b'], text: 'Lunch at 12', urgent: false }, expect.anything());
    await user.selectOptions(screen.getByLabelText('Emcee'), 'timer.b');
    await user.click(screen.getByRole('button', { name: /Send/ }));
    expect(send).toHaveBeenLastCalledWith({ entityIds: ['timer.b'], text: 'Lunch at 12', urgent: false }, expect.anything());
  });
});
