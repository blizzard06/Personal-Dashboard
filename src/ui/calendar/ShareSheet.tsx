/**
 * "Share with <Partner>" — content of the event sheet's share step (hosted inside EventSheet, which
 * is the one mounted sheet). Two options with their plain consequences:
 *   - "Show it in Ours here" (default): sets the dashboard-only flag; stays on my calendar.
 *   - "Move it to Ours": events.move; only when organizerSelf && !recurring && eventType default,
 *     otherwise disabled with a one-line reason.
 * Recurring events ask "This event / All events in the series" for the flag.
 * The confirm button calls the action DIRECTLY in the tap (token gesture).
 */
import { Alert, Button, Group, Radio, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import type { CalEvent } from '../../domain/types';
import { canMoveToOurs } from '../../domain/calendarMerge';
import { useProfiles } from '../../state/useProfiles';
import { useToast } from '../../state/useToast';
import { PlainText } from '../components/PlainText';
import { eventTitle, type ShareScope } from './calendarUi';
import { useEventActions } from './useEventActions';

export interface ShareSheetProps {
  event: CalEvent;
  /** True when the event already shows in Ours (effective flag, instance beats series). */
  shownInOurs: boolean;
  onDone: () => void;
  onCancel: () => void;
}

type Choice = 'flag' | 'move';

export function ShareSheet({ event, shownInOurs, onDone, onCancel }: ShareSheetProps) {
  const { nameOf, partnerRole } = useProfiles();
  const actions = useEventActions();
  const toast = useToast();
  const partner = partnerRole ? nameOf(partnerRole) : 'your partner';
  const [choice, setChoice] = useState<Choice>('flag');
  const [scope, setScope] = useState<ShareScope>('instance');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const moveCheck = canMoveToOurs(event);
  const moveReason = !actions.targets.ours
    ? 'The Ours calendar isn’t set up yet. Finish it in Setup & Health.'
    : moveCheck.ok ? null : moveCheck.reason;
  const recurring = event.recurringEventId != null;

  const confirmLabel = choice === 'move' ? 'Move to Ours' : shownInOurs ? 'Stop showing in Ours' : 'Show in Ours';

  const onConfirm = () => {
    setError(null);
    // Called synchronously in the tap: starts the Google grant first if needed.
    const p = choice === 'move'
      ? actions.moveToOurs(event)
      : actions.setShowInOurs(event, shownInOurs ? '0' : '1', recurring ? scope : 'instance');
    setBusy(true);
    void p.then((r) => {
      setBusy(false);
      if (!r.ok) { setError(r.message); return; }
      toast.show({
        tone: 'success',
        message: choice === 'move' ? 'Moved to Ours' : shownInOurs ? 'No longer shown in Ours' : `Shown in Ours for ${partner}`,
      });
      onDone();
    });
  };

  return (
    <Stack gap="md">
      <PlainText text={eventTitle(event)} fw={500} linkify={false} />
      <Radio.Group value={choice} onChange={(v) => setChoice(v === 'move' ? 'move' : 'flag')} label="How do you want to share it?">
        <Stack gap="sm" mt="xs">
          <Radio
            value="flag"
            label={shownInOurs ? 'Stop showing it in Ours here' : 'Show it in Ours here'}
            description={shownInOurs
              ? `Stays on my calendar and disappears from the dashboard’s Ours view. ${partner} still sees it under my name.`
              : `Stays on my calendar and shows in the dashboard’s Ours view only. ${partner} gets no reminder.`}
            styles={{ body: { minHeight: 44 } }}
          />
          <Radio
            value="move"
            label="Move it to Ours"
            disabled={moveReason != null}
            description={moveReason ?? 'Shows in Google Calendar too. Both of us get reminders. Leaves my calendar.'}
            styles={{ body: { minHeight: 44 } }}
          />
        </Stack>
      </Radio.Group>

      {recurring && choice === 'flag' ? (
        <Radio.Group value={scope} onChange={(v) => setScope(v === 'series' ? 'series' : 'instance')} label="This is a repeating event">
          <Group gap="lg" mt="xs">
            <Radio value="instance" label="This event" styles={{ body: { minHeight: 44, alignItems: 'center' } }} />
            <Radio value="series" label="All events in the series" styles={{ body: { minHeight: 44, alignItems: 'center' } }} />
          </Group>
        </Radio.Group>
      ) : null}

      {error ? <Alert color="red" variant="light" role="alert" title="Couldn’t share the event">{error}</Alert> : null}
      {choice === 'flag' && !shownInOurs && moveReason == null ? (
        <Text size="xs" c="dimmed">{`To remind ${partner} too, use “Move it to Ours”.`}</Text>
      ) : null}

      <Group justify="flex-end" gap="sm">
        <Button variant="default" onClick={onCancel} mih={44}>Cancel</Button>
        <Button onClick={onConfirm} loading={busy} mih={44}>{confirmLabel}</Button>
      </Group>
    </Stack>
  );
}
