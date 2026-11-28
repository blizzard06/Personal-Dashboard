/**
 * Task editor sheet (create/edit). OWNER: ui-todos-builder (props are a cross-builder contract).
 * Hosted ONCE by layout/EditorHost; open it anywhere with useEditors().openTaskEditor({taskId}|{defaults}).
 *
 * Fields: title, list (mine / Ours), assignee (Ours only: A, B, Both), CategoryPicker, due chips
 * (No date / Today / Tomorrow / Pick) + optional time, notes, alert preview line. Warnings: due in
 * < 1 hour, an assignee isn't set up yet, and an inline confirmation when a list/assignee change
 * removes someone's reminder. The partner's personal list opens read-only (tick only).
 *
 * Token gesture: Save calls useTasks().create/update DIRECTLY in the click handler (no await
 * before), which opens the Google grant synchronously when a due date needs an alert. The sheet
 * closes straight away (Firestore writes may stay pending offline); failures arrive as toasts.
 */
import {
  Alert, Button, Group, SegmentedControl, Stack, Text, TextInput, Textarea, UnstyledButton,
} from '@mantine/core';
import { DatePickerInput, TimePicker } from '@mantine/dates';
import { useMediaQuery } from '@mantine/hooks';
import { IconAlertTriangle, IconBell, IconBellOff, IconX } from '@tabler/icons-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ISODate, ListId, Role, Task } from '../../domain/types';
import { assigneesForList, canEditTask, listChangeEffect } from '../../domain/tasks';
import { addDays, browserTimeZone, formatDueLabel, isValidHHmm, isValidISODate, safeTimeZone, todayISO } from '../../domain/time';
import { DEFAULT_ALERT_TIME, otherRole } from '../../domain/defaults';
import type { TaskEditorDefaults, TaskEditorRequest } from '../../state/editors';
import { useTasks } from '../../state/useTasks';
import { useProfiles } from '../../state/useProfiles';
import { useToast } from '../../state/useToast';
import type { ConnectResult } from '../../state/googleGrant';
import { ResponsiveSheet, SheetFooter } from '../components/ResponsiveSheet';
import { ListSkeleton } from '../components/ListSkeleton';
import { Breadcrumb } from '../components/Breadcrumb';
import { PeopleBadges } from '../components/PersonBadge';
import { v } from '../theme';
import { CategoryPicker } from './CategoryPicker';
import { looksLikeNumber } from '../documents/documentUi';
import { pushRecentCategory } from './prefs';
import { useFixAlert, useHasCalendarToken, useNow } from './hooks';
import {
  alertPreviewLine, alertRowState, assigneeAlertTimes, dueSoonWarning, joinNames, listLabel, noTimeNote, normaliseForm, taskPatch, type TaskForm,
} from './todoModel';

export interface TaskEditorProps {
  opened: boolean;
  /** null while closed. taskId → edit; otherwise create with defaults. */
  request: TaskEditorRequest | null;
  onClose: () => void;
}

const requestKeys = new WeakMap<TaskEditorRequest, number>();
let nextRequestKey = 1;
/** Stable key per open request, so each open starts with a fresh form. */
function keyFor(req: TaskEditorRequest): number {
  let k = requestKeys.get(req);
  if (k == null) {
    k = nextRequestKey++;
    requestKeys.set(req, k);
  }
  return k;
}

export function TaskEditor({ opened, request, onClose }: TaskEditorProps) {
  const { byId, loading } = useTasks();
  const [guard, setGuard] = useState({ dirty: false, picking: false });
  const { myRole } = useProfiles();
  // Keep the last request while the sheet animates closed, so the content doesn't flash empty.
  const last = useRef<TaskEditorRequest | null>(null);
  if (request) last.current = request;
  const shown = request ?? last.current;
  const task = shown?.taskId ? byId(shown.taskId) : undefined;
  const readOnly = task != null && myRole != null && !canEditTask(task, myRole);
  const title = shown?.taskId ? (readOnly ? 'To-do' : 'Edit to-do') : 'New to-do';

  let body: ReactNode = null;
  if (shown && myRole) {
    if (shown.taskId && !task) {
      body = loading
        ? <ListSkeleton rows={2} label="Loading the to-do" />
        : (
          <Stack gap="md">
            <Text size="sm">This to-do was deleted or no longer exists.</Text>
            <Group justify="flex-end"><Button onClick={onClose} mih={44}>Close</Button></Group>
          </Stack>
        );
    } else if (task && readOnly) {
      body = <ReadOnlyTask key={task.id} task={task} onClose={onClose} />;
    } else {
      body = <EditorForm key={keyFor(shown)} me={myRole} task={task} defaults={shown.defaults} onClose={onClose} onGuardChange={setGuard} />;
    }
  }

  return (
    <ResponsiveSheet
      opened={opened}
      onClose={() => { setGuard({ dirty: false, picking: false }); onClose(); }}
      title={title}
      size="lg"
      dirty={opened && guard.dirty}
      discardTitle={task ? 'Discard your changes to this to-do?' : 'Discard this to-do?'}
      closeOnEscape={!guard.picking}
    >
      {body}
    </ResponsiveSheet>
  );
}

function ReadOnlyTask({ task, onClose }: { task: Task; onClose: () => void }) {
  const { setDone } = useTasks();
  const { nameOf } = useProfiles();
  const now = useNow();
  const done = task.status === 'done';
  const owner = task.list === 'ours' ? null : task.list;
  return (
    <Stack gap="md">
      <Text fz={20} fw={600} style={{ overflowWrap: 'anywhere' }}>{task.title}</Text>
      <Stack gap={6}>
        <Text size="sm" c="dimmed">{listLabel(task.list, nameOf)}</Text>
        <Breadcrumb categoryId={task.categoryId} fz={14} />
        {task.dueDate ? <Text size="sm">Due {formatDueLabel(task.dueDate, task.dueTime, todayISO(safeTimeZone(task.timeZone), now))}</Text> : <Text size="sm" c="dimmed">No due date</Text>}
        <PeopleBadges roles={task.assignees} />
        {task.notes ? <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{task.notes}</Text> : null}
      </Stack>
      {owner ? (
        <Text size="sm" c="dimmed">
          Only {nameOf(owner)} can change to-dos on {nameOf(owner)}'s list. You can tick it off.
        </Text>
      ) : null}
      <Group justify="flex-end" gap="sm">
        <Button variant="default" onClick={onClose} mih={44}>Close</Button>
        <Button
          mih={44}
          onClick={() => {
            void setDone(task, !done);
            onClose();
          }}
        >
          {done ? 'Reopen' : 'Mark done'}
        </Button>
      </Group>
    </Stack>
  );
}

type AssigneeChoice = Role | 'both';
const toChoice = (assignees: Role[]): AssigneeChoice => (assignees.length === 1 && assignees[0] ? assignees[0] : 'both');
const fromChoice = (c: AssigneeChoice): Role[] => (c === 'both' ? ['A', 'B'] : [c]);

function initialForm(me: Role, task: Task | undefined, defaults: Partial<TaskEditorDefaults> | undefined): TaskForm {
  if (task) {
    return { title: task.title, notes: task.notes, list: task.list, assignees: task.assignees, categoryId: task.categoryId, dueDate: task.dueDate, dueTime: task.dueTime };
  }
  let list: ListId = defaults?.list ?? me;
  let requested = defaults?.assignees;
  if (list !== 'ours' && list !== me) {
    // Nobody adds to the partner's personal list: assigning to them goes through Ours.
    requested = [list];
    list = 'ours';
  }
  const dueDate = defaults?.dueDate && isValidISODate(defaults.dueDate) ? defaults.dueDate : null;
  return {
    title: defaults?.title ?? '',
    notes: '',
    list,
    assignees: assigneesForList(list, requested),
    categoryId: defaults?.categoryId ?? null,
    dueDate,
    dueTime: dueDate && defaults?.dueTime && isValidHHmm(defaults.dueTime) ? defaults.dueTime : null,
  };
}

function DueChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button
      variant={active ? 'filled' : 'default'}
      aria-pressed={active}
      onClick={onClick}
      mih={44}
      radius="xl"
      px="md"
    >
      {children}
    </Button>
  );
}

interface EditorFormProps {
  me: Role;
  task: Task | undefined;
  defaults: Partial<TaskEditorDefaults> | undefined;
  onClose: () => void;
  /** Unsaved input / an open category list, so the sheet can guard closing. */
  onGuardChange?: (g: { dirty: boolean; picking: boolean }) => void;
}

function EditorForm({ me, task, defaults, onClose: closeSheet, onGuardChange }: EditorFormProps) {
  const { create, update, remove, setDone } = useTasks();
  const { byRole, nameOf, me: myProfile } = useProfiles();
  const toast = useToast();
  const now = useNow(30_000);
  const touch = useMediaQuery('(pointer: coarse)', false) ?? false;
  const hasToken = useHasCalendarToken();
  const fixAlert = useFixAlert();

  const [form, setForm] = useState<TaskForm>(() => initialForm(me, task, defaults));
  const [initial] = useState(form);
  const [pickerOpen, setPickerOpen] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useEffect(() => { onGuardChange?.({ dirty, picking: pickerOpen }); }, [dirty, pickerOpen, onGuardChange]);
  // Saving / Cancel / Delete close on purpose: never ask "Discard?" then.
  const onClose = () => { onGuardChange?.({ dirty: false, picking: false }); closeSheet(); };
  const [titleError, setTitleError] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [showTime, setShowTime] = useState(form.dueTime != null);
  const [confirming, setConfirming] = useState(false);

  const partner = otherRole(me);
  const zone = safeTimeZone(task?.timeZone ?? myProfile?.timeZone ?? browserTimeZone());
  const today = todayISO(zone, now);
  const tomorrow = addDays(today, 1);
  const defaultAlertTime = myProfile?.defaultAlertTime ?? DEFAULT_ALERT_TIME;
  const assignees = assigneesForList(form.list, form.assignees);
  const set = (patch: Partial<TaskForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setConfirming(false);
  };

  const removedReminders = useMemo(() => {
    if (!task || (task.dueDate == null && form.dueDate == null)) return [];
    return listChangeEffect(task, form.list, form.list === 'ours' ? form.assignees : undefined).removed;
  }, [task, form.list, form.assignees, form.dueDate]);

  const onListChange = (value: string) => {
    const list: ListId = value === 'ours' ? 'ours' : me;
    if (list === form.list) return;
    if (list === 'ours') {
      // Existing to-do moving to Ours keeps its people (nobody silently gains or loses a reminder).
      set({ list, assignees: task ? (task.list === 'ours' ? task.assignees : form.assignees) : ['A', 'B'] });
    } else {
      set({ list, assignees: [me] });
    }
  };

  const setDue = (dueDate: ISODate | null) => {
    set({ dueDate, dueTime: dueDate ? form.dueTime : null });
    if (!dueDate) setShowTime(false);
  };

  const reportGrant = (grant: ConnectResult | null, title: string) => {
    if (!grant || grant.ok) return;
    if (grant.error.kind === 'popup-closed') {
      toast.show({ message: `Saved "${title}". The alert isn't set yet: tap "Alert not set — tap to fix" on the to-do.`, tone: 'warning', durationMs: 8000 });
    } else {
      toast.error(`Saved "${title}", but the alert isn't set: ${grant.error.message}`, 'Alert not set');
    }
  };

  /** MUST stay synchronous up to create/update (token gesture). */
  const save = (confirmed: boolean) => {
    const f = normaliseForm({ ...form, assignees });
    if (!f.title) {
      setTitleError('Give the to-do a title.');
      return;
    }
    if (f.dueTime != null && !isValidHHmm(f.dueTime)) {
      setTimeError('Enter a time like 17:00, or remove the time.');
      return;
    }
    if (removedReminders.length > 0 && !confirmed) {
      setConfirming(true);
      return;
    }
    if (task) {
      const patch = taskPatch(task, f);
      if (Object.keys(patch).length === 0) {
        onClose();
        return;
      }
      const p = update(task.id, patch);
      pushRecentCategory(f.categoryId);
      onClose();
      void p.then((r) => reportGrant(r.grant, f.title)).catch((e: unknown) => {
        toast.error(`Couldn't save "${f.title}": ${e instanceof Error ? e.message : 'please try again.'}`);
      });
      return;
    }
    const p = create({
      title: f.title, notes: f.notes, list: f.list, assignees: f.assignees, categoryId: f.categoryId,
      dueDate: f.dueDate, dueTime: f.dueTime, timeZone: zone, sourceDocId: null,
    });
    pushRecentCategory(f.categoryId);
    onClose();
    void p.then((r) => reportGrant(r.grant, f.title)).catch((e: unknown) => {
      toast.error(`Couldn't add "${f.title}": ${e instanceof Error ? e.message : 'please try again.'}`);
    });
  };

  const pickActive = form.dueDate != null && form.dueDate !== today && form.dueDate !== tomorrow;
  // Without a time each assignee's reminder uses THEIR default time and zone (alerts.alertTiming).
  const alertTimes = assigneeAlertTimes(assignees, byRole, zone);
  const hasTime = showTime && form.dueTime != null;
  const soon = hasTime
    ? dueSoonWarning(form.dueDate, form.dueTime, zone, now, defaultAlertTime)
    : alertTimes.map((t) => dueSoonWarning(form.dueDate, null, t.zone, now, t.time)).find((w) => w != null) ?? null;
  const titleHasNumber = looksLikeNumber(form.title);
  const notSetUp = form.dueDate ? assignees.filter((r) => byRole[r]?.deadlinesCalendarId == null) : [];
  const existingAlert = task ? alertRowState(task, byRole, hasToken) : null;
  const removedNames = joinNames(removedReminders.map(nameOf));

  return (
    <Stack gap="md">
      <TextInput
        label="Title"
        placeholder="What needs doing?"
        value={form.title}
        onChange={(e) => {
          set({ title: e.currentTarget.value });
          if (titleError) setTitleError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save(false);
          }
        }}
        error={titleError}
        // Titles go into Google Calendar pop-ups and reminder emails.
        description={titleHasNumber ? 'This looks like it contains a document number. Titles appear in calendar reminders and emails, so leave numbers out.' : undefined}
        styles={titleHasNumber ? { description: { color: v('warning') } } : undefined}
        maxLength={200}
        required
        data-autofocus={task ? undefined : true}
        size="md"
      />

      <Stack gap={4}>
        <Text size="sm" fw={500} id="task-editor-list">List</Text>
        <SegmentedControl
          aria-labelledby="task-editor-list"
          value={form.list === 'ours' ? 'ours' : me}
          onChange={onListChange}
          data={[{ value: me, label: nameOf(me) }, { value: 'ours', label: 'Ours' }]}
          fullWidth
        />
      </Stack>

      {form.list === 'ours' ? (
        <Stack gap={4}>
          <Text size="sm" fw={500} id="task-editor-assignee">Who's doing it</Text>
          <SegmentedControl
            aria-labelledby="task-editor-assignee"
            value={toChoice(assignees)}
            onChange={(c) => set({ assignees: fromChoice(c === 'A' || c === 'B' ? c : 'both') })}
            data={[
              { value: 'A', label: nameOf('A') },
              { value: 'B', label: nameOf('B') },
              { value: 'both', label: 'Both' },
            ]}
            fullWidth
          />
          {assignees.length === 2 ? <Text size="xs" c="dimmed">One joint job: whoever does it ticks it off for both.</Text> : null}
        </Stack>
      ) : null}

      {removedReminders.length > 0 ? (
        <Alert color="yellow" variant="light" icon={<IconBellOff size={18} />} title={`${removedNames} will no longer be reminded`}>
          Saving removes {removedNames}'s reminder from Google Calendar.
        </Alert>
      ) : null}

      <CategoryPicker value={form.categoryId} onChange={(categoryId) => set({ categoryId })} onOpenChange={setPickerOpen} />

      <Stack gap={6}>
        <Text size="sm" fw={500} id="task-editor-due">Due</Text>
        <Group gap="xs" role="group" aria-labelledby="task-editor-due">
          <DueChip active={form.dueDate == null && !picking} onClick={() => { setPicking(false); setDue(null); }}>No date</DueChip>
          <DueChip active={form.dueDate === today} onClick={() => { setPicking(false); setDue(today); }}>Today</DueChip>
          <DueChip active={form.dueDate === tomorrow} onClick={() => { setPicking(false); setDue(tomorrow); }}>Tomorrow</DueChip>
          <DueChip active={pickActive || picking} onClick={() => setPicking(true)}>
            {pickActive && form.dueDate ? formatDueLabel(form.dueDate, null, today) : 'Pick a date'}
          </DueChip>
        </Group>
        {picking || pickActive ? (
          touch ? (
            <TextInput
              type="date"
              label="Due date"
              value={form.dueDate ?? ''}
              onChange={(e) => {
                const val = e.currentTarget.value;
                setDue(isValidISODate(val) ? val : null);
              }}
              size="md"
            />
          ) : (
            <DatePickerInput
              label="Due date"
              placeholder="Pick a date"
              value={form.dueDate}
              onChange={(val) => setDue(typeof val === 'string' && isValidISODate(val) ? val : null)}
              valueFormat="ddd D MMM YYYY"
              firstDayOfWeek={1}
              clearable
              popoverProps={{ withinPortal: true }}
            />
          )
        ) : null}
        {form.dueDate ? (
          showTime ? (
            <Group gap="xs" align="flex-end" wrap="nowrap">
              <TimePicker
                label="Time"
                // 24-hour, like every list and grid in the app (a native time input shows AM/PM).
                format="24h"
                hoursInputLabel="Hours"
                minutesInputLabel="Minutes"
                value={form.dueTime ?? ''}
                onChange={(val) => {
                  set({ dueTime: val ? val.slice(0, 5) : null });
                  if (timeError) setTimeError(null);
                }}
                error={timeError}
                size="md"
                style={{ flex: 1 }}
              />
              <Button
                variant="subtle"
                color="gray"
                mih={44}
                leftSection={<IconX size={16} />}
                onClick={() => {
                  setShowTime(false);
                  set({ dueTime: null });
                  setTimeError(null);
                }}
              >
                Remove time
              </Button>
            </Group>
          ) : (
            <UnstyledButton onClick={() => setShowTime(true)} mih={44} style={{ color: v('accent'), fontWeight: 500, fontSize: 14, alignSelf: 'flex-start' }}>
              + Add a time
            </UnstyledButton>
          )
        ) : null}
      </Stack>

      <Textarea
        label="Notes"
        placeholder="Anything worth remembering (optional)"
        value={form.notes}
        onChange={(e) => set({ notes: e.currentTarget.value })}
        autosize
        minRows={2}
        maxRows={8}
        maxLength={5000}
      />

      <Stack gap={6}>
        {form.dueDate ? (
          <Group gap={6} wrap="nowrap" align="flex-start">
            <IconBell size={16} stroke={1.6} style={{ marginTop: 2, flex: 'none' }} aria-hidden="true" />
            <Stack gap={0}>
              <Text size="sm">{alertPreviewLine(assignees, nameOf)}</Text>
              {!form.dueTime || !showTime ? (
                <Text size="xs" c="dimmed">{noTimeNote(alertTimes, me, zone, nameOf)}</Text>
              ) : null}
            </Stack>
          </Group>
        ) : (
          <Text size="sm" c="dimmed">Add a due date to get a reminder through Google Calendar.</Text>
        )}
        {soon ? (
          <Alert color="yellow" variant="light" icon={<IconAlertTriangle size={18} />} p="xs">{soon}</Alert>
        ) : null}
        {notSetUp.map((r) => (
          <Alert key={r} color="gray" variant="light" icon={<IconBellOff size={18} />} p="xs">
            {r === me ? "You won't be reminded until you finish setup (Setup & Health)." : `${nameOf(r)} won't be reminded until they finish setup`}
          </Alert>
        ))}
        {existingAlert?.kind === 'broken' ? (
          <Alert color="red" variant="light" icon={<IconAlertTriangle size={18} />} p="xs" title="Alert not set">
            <Stack gap={6}>
              {existingAlert.detail ? <Text size="sm">{existingAlert.detail}</Text> : <Text size="sm">Google Calendar hasn't got this reminder yet.</Text>}
              <Button size="compact-md" variant="light" color="red" onClick={fixAlert} style={{ alignSelf: 'flex-start' }}>Try again</Button>
            </Stack>
          </Alert>
        ) : null}
      </Stack>

      {confirming ? (
        <Alert color="yellow" variant="outline" role="alertdialog" aria-label="Confirm reminder removal" title={`${removedNames} will no longer be reminded. Save anyway?`}>
          <Group gap="sm" mt="xs">
            <Button color="yellow" c="dark" mih={44} onClick={() => save(true)}>Save anyway</Button>
            <Button variant="default" mih={44} onClick={() => setConfirming(false)}>Keep editing</Button>
          </Group>
        </Alert>
      ) : null}

      {form.list === me ? (
        <Text size="xs" c="dimmed">Only you can change to-dos on your list; {nameOf(partner)} can see and tick them.</Text>
      ) : null}
      {task ? (
        // Quiet secondary actions, away from Save (Delete has the Undo toast).
        <Group gap="xs" justify="flex-start">
          <Button
            variant="subtle"
            mih={44}
            onClick={() => {
              void setDone(task, task.status !== 'done');
              onClose();
            }}
          >
            {task.status === 'done' ? 'Reopen' : 'Mark done'}
          </Button>
          <Button
            variant="subtle"
            color="red"
            mih={44}
            onClick={() => {
              void remove(task);
              onClose();
            }}
          >
            Delete to-do
          </Button>
        </Group>
      ) : null}
      <SheetFooter>
        <Button variant="default" onClick={onClose} mih={44}>Cancel</Button>
        <Button onClick={() => save(false)} mih={44} disabled={confirming}>
          {task ? 'Save changes' : 'Add to-do'}
        </Button>
      </SheetFooter>
    </Stack>
  );
}
