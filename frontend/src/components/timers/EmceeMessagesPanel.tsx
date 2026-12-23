import { useState } from 'react';
import type { FormEvent } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { useDeleteEmceeMessage, useEmceeMessages, useSendEmceeMessage } from '../../api/emceeMessages';
import { usePermission } from '../../hooks/usePermission';
import { useUiStore } from '../../stores/ui';
import { Section } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import type { TimerInstance } from '../../types/api';

/** Send a note to one emcee page or all of them, and see whether it has been acknowledged. */
export function EmceeMessagesPanel({ timers }: { timers: TimerInstance[] }) {
  const canSend = usePermission('prompter:edit');
  const pushToast = useUiStore((s) => s.pushToast);
  const [target, setTarget] = useState('');
  const [text, setText] = useState('');
  const [urgent, setUrgent] = useState(false);
  const ids = timers.filter((t) => !target || t.entity_id === target).map((t) => t.entity_id);
  const messages = useEmceeMessages(ids);
  const send = useSendEmceeMessage();
  const remove = useDeleteEmceeMessage();
  const nameOf = (id: string) => timers.find((t) => t.entity_id === id)?.display_name ?? id;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    send.mutate(
      { entityIds: ids, text: text.trim(), urgent },
      {
        onSuccess: () => {
          setText('');
          setUrgent(false);
        },
        onError: (err) => pushToast(err instanceof Error ? err.message : 'Could not send the message', 'error'),
      },
    );
  };

  return (
    <Section title="Emcee messages" description="Shown on the emcee page until the emcee acknowledges them.">
      <div className="flex flex-col gap-3 p-4">
        <label className="flex items-center gap-2 text-[13px] font-medium text-neutral-700">
          Emcee
          <select className="h-9 rounded-lg border border-vmd-border bg-white px-2 text-sm" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">All emcees</option>
            {timers.map((t) => (
              <option key={t.entity_id} value={t.entity_id}>{t.display_name}</option>
            ))}
          </select>
        </label>
        {canSend && (
          <form className="flex flex-wrap items-center gap-2" onSubmit={submit}>
            <input
              aria-label="Message"
              className="h-9 min-w-0 flex-1 basis-64 rounded-lg border border-vmd-border px-3 text-sm"
              placeholder="Message to the emcee"
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <label className="flex items-center gap-1.5 text-[13px] text-neutral-700">
              <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> Urgent
            </label>
            <Button variant="primary" type="submit" disabled={!text.trim() || send.isPending}><Send size={14} /> Send</Button>
          </form>
        )}
        {messages.length > 0 && (
          <ul className="max-h-64 divide-y divide-vmd-border overflow-y-auto">
            {messages.slice(0, 30).map((m) => (
              <li key={m.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-vmd-textStrong">{m.text}</span>
                  <span className="text-xs text-vmd-textSubtle">{nameOf(m.timer_entity_id)}{m.created_by ? ` · ${m.created_by}` : ''}</span>
                </span>
                {m.urgent && <Badge tone="live">Urgent</Badge>}
                <Badge tone="neutral">{m.acknowledged_at ? 'Seen' : 'Not seen'}</Badge>
                {canSend && (
                  <button type="button" aria-label={`Delete message ${m.text}`} onClick={() => remove.mutate(m)} className="flex h-8 w-8 items-center justify-center rounded-lg text-vmd-textSubtle hover:bg-red-50 hover:text-vmd-danger"><Trash2 size={14} /></button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
