/**
 * Create / edit form for my own and Ours events: title, calendar (<my name> / Ours, create only),
 * date, time or all-day, location, notes. Save calls the write DIRECTLY in the tap so the Google
 * token request (if needed) starts inside the gesture.
 */
import { Alert, Button, Group, SegmentedControl, Stack, Switch, Text, TextInput, Textarea } from '@mantine/core';
import { useEffect, useState } from 'react';
import type { CalEvent } from '../../domain/types';
import { useProfiles } from '../../state/useProfiles';
import { useToast } from '../../state/useToast';
import { endsNextDay, validateEventForm, type EventForm, type EventFormErrors, type EventTarget } from './calendarUi';
import { useEventActions } from './useEventActions';
import { SheetFooter } from '../components/ResponsiveSheet';

export interface EventFormPanelProps {
  initial: EventForm;
  /** Editing this event (calendar can't change); undefined = create. */
  editing?: CalEvent;
  onDone: () => void;
  onCancel: () => void;
  /** Unsaved input, so the sheet asks before discarding it. */
  onDirtyChange?: (dirty: boolean) => void;
}

export function EventFormPanel({ initial, editing, onDone: done, onCancel: cancel, onDirtyChange }: EventFormPanelProps) {
  const { nameOf, myRole } = useProfiles();
  const actions = useEventActions();
  const toast = useToast();
  const [form, setForm] = useState<EventForm>(() =>
    initial.target === 'ours' && actions.targets.ours == null && !editing ? { ...initial, target: 'mine' } : initial);
  const [errors, setErrors] = useState<EventFormErrors>({});
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const set = <K extends keyof EventForm>(k: K, value: EventForm[K]) => setForm((f) => ({ ...f, [k]: value }));
  const [start] = useState(form);
  const dirty = JSON.stringify(form) !== JSON.stringify(start);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const onDone = () => { onDirtyChange?.(false); done(); };
  const onCancel = () => { onDirtyChange?.(false); cancel(); };

  const myName = myRole ? nameOf(myRole) : 'Me';
  const oursReady = actions.targets.ours != null;
  const recurring = editing?.recurringEventId != null;

  const onSave = () => {
    const errs = validateEventForm(form);
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    setSaveError(null);
    // No await before this call: it starts the Google grant inside the tap when needed.
    const p = editing ? actions.update(editing, form) : actions.create(form);
    setBusy(true);
    void p.then((r) => {
      setBusy(false);
      if (!r.ok) { setSaveError(r.message); return; }
      toast.show({ tone: 'success', message: editing ? 'Event updated' : form.target === 'ours' ? 'Added to Ours' : 'Event added' });
      onDone();
    });
  };

  return (
    <Stack gap="sm">
      <TextInput
        label="Title"
        value={form.title}
        onChange={(e) => set('title', e.currentTarget.value)}
        error={errors.title}
        required
        data-autofocus
        maxLength={300}
      />
      {!editing ? (
        <Stack gap={4}>
          <Text size="sm" fw={500} id="event-calendar-label">Calendar</Text>
          <SegmentedControl
            aria-labelledby="event-calendar-label"
            value={form.target}
            onChange={(v) => set('target', v as EventTarget)}
            data={[
              { value: 'mine', label: myName },
              { value: 'ours', label: 'Ours', disabled: !oursReady },
            ]}
            fullWidth
            styles={{ label: { minHeight: 36, display: 'flex', alignItems: 'center', justifyContent: 'center' } }}
          />
          {!oursReady ? <Text size="xs" c="dimmed">The Ours calendar isn’t set up yet, so new events go on your calendar.</Text> : null}
          {form.target === 'ours' ? <Text size="xs" c="dimmed">Ours events show in both of your Google Calendars, and you both get reminders.</Text> : null}
        </Stack>
      ) : null}
      <Group grow align="flex-start" gap="sm">
        <TextInput type="date" label={form.allDay ? 'First day' : 'Date'} value={form.date} onChange={(e) => set('date', e.currentTarget.value)} error={errors.date} required />
        {form.allDay ? (
          <TextInput type="date" label="Last day" value={form.lastDate} min={form.date} onChange={(e) => set('lastDate', e.currentTarget.value)} error={errors.lastDate} />
        ) : null}
      </Group>
      <Switch
        label="All day"
        checked={form.allDay}
        onChange={(e) => {
          const allDay = e.currentTarget.checked;
          setForm((f) => ({ ...f, allDay, lastDate: f.lastDate < f.date ? f.date : f.lastDate }));
        }}
        styles={{ body: { minHeight: 44, alignItems: 'center' } }}
      />
      {!form.allDay ? (
        <Stack gap={4}>
          <Group grow gap="sm" align="flex-start">
            <TextInput type="time" label="Starts" value={form.startTime} onChange={(e) => set('startTime', e.currentTarget.value)} error={errors.startTime} />
            <TextInput type="time" label="Ends" value={form.endTime} onChange={(e) => set('endTime', e.currentTarget.value)} error={errors.endTime} />
          </Group>
          {endsNextDay(form) && !errors.endTime && form.endTime !== form.startTime ? <Text size="xs" c="dimmed">Ends the next day.</Text> : null}
        </Stack>
      ) : null}
      <TextInput label="Location" value={form.location} onChange={(e) => set('location', e.currentTarget.value)} maxLength={500} />
      <Textarea label="Notes" value={form.notes} onChange={(e) => set('notes', e.currentTarget.value)} autosize minRows={2} maxRows={6} maxLength={4000} />
      {recurring ? <Text size="xs" c="dimmed">Changes apply to this event only. To change every event in the series, open it in Google Calendar.</Text> : null}
      {saveError ? <Alert color="red" variant="light" role="alert" title="Couldn’t save the event">{saveError}</Alert> : null}
      <SheetFooter>
        <Button variant="default" onClick={onCancel} mih={44}>Cancel</Button>
        <Button onClick={onSave} loading={busy} mih={44}>{editing ? 'Save changes' : 'Add event'}</Button>
      </SheetFooter>
    </Stack>
  );
}
