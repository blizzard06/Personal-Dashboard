/** Test fixtures for calendar UI tests. */
import type { CalEvent, MergedEvent } from '../../../domain/types';

export function calEvent(patch: Partial<CalEvent> = {}): CalEvent {
  return {
    id: 'ev1', calendarId: 'asha@example.com', source: 'A', summary: 'Dentist', description: '', location: '',
    start: { dateTime: '2026-11-28T09:00:00Z' }, end: { dateTime: '2026-11-28T10:00:00Z' }, allDay: false,
    htmlLink: 'https://calendar.google.com/event?eid=1', iCalUID: 'uid1', recurringEventId: null, originalStartTime: null,
    organizerSelf: true, eventType: 'default', status: 'confirmed', isPrivateHidden: false, showOnShared: null,
    hdKind: null, hdTaskId: null, hdFor: null, selfResponse: null, ...patch,
  };
}
export function merged(event: CalEvent, patch: Partial<MergedEvent> = {}): MergedEvent {
  return { key: `${event.iCalUID}|${event.originalStartTime ?? ''}`, event, people: event.source === 'A' || event.source === 'B' ? [event.source] : [], inOurs: event.source === 'ours', seriesShared: false, ...patch };
}
