/**
 * Demo seed: visibly example data for Asha (A) and Ben (B), relative to "now". OWNER: data-builder.
 * - starter categories; ~12 to-dos across Asha's, Ben's and Ours lists (overdue / due today /
 *   next week / undated / done / both) plus one renewal to-do per document;
 * - 4 documents: Asha's passport (Drive, her IDs folder, ~8 months to expiry), Ben's driving
 *   licence (Drive, his IDs folder), the flat lease (Drive, Asha's folder) and home insurance
 *   (Drive, Ben's folder, expiring soon). ID storage mode is 'drive' (owner addendum: no vault);
 * - ~20 calendar entries over the next two weeks on Asha's primary + Work calendar, Ben's primary
 *   + Gym calendar and Ours: one joint invitation on both primaries (same id + iCalUID), a weekly series with one
 *   flagged instance, a Private event on Ben's calendar, a declined invitation, a past event;
 * - empty Deadlines calendars: the app's real reconciler creates the alert events once a calendar
 *   token is granted ("Load calendar").
 */
import type { Category, DocumentRecord, Household, ISODate, ISOTimestamp, Role, Task, UserProfile } from '../../domain/types';
import { DEFAULT_HOUSEHOLD, DEMO_NAMES, defaultProfile } from '../../domain/defaults';
import { base32hexEncode } from '../../domain/ids';
import { starterCategoryId, starterCategorySeed } from '../../domain/categories';
import { renewalTaskFor } from '../../domain/documents';
import { addDays, todayISO, zonedToInstant } from '../../domain/time';
import { buildDocument, buildTask } from '../firebase/storeLogic';
import type { NewDocumentInput, NewTaskInput } from '../backend';
import { expandSeries, type DemoCalendarMeta, type DemoCalendarState, type RawAttendee, type RawEvent } from './demoCalendar';
import { demoWebViewLink, type DemoDriveFile, type DemoDriveState } from './demoDrive';

export const DEMO_ZONE = 'Europe/London';

export const DEMO_PEOPLE: Record<Role, { uid: string; email: string; name: string }> = {
  A: { uid: 'demo-uid-asha', email: 'asha@example.com', name: DEMO_NAMES.A },
  B: { uid: 'demo-uid-ben', email: 'ben@example.com', name: DEMO_NAMES.B },
};

export const DEMO_CALENDARS = {
  A: DEMO_PEOPLE.A.email,
  B: DEMO_PEOPLE.B.email,
  aWork: 'demo-asha-work@group.calendar.google.com',
  bGym: 'demo-ben-gym@group.calendar.google.com',
  ours: 'demo-ours@group.calendar.google.com',
  deadlinesA: 'demo-deadlines-asha@group.calendar.google.com',
  deadlinesB: 'demo-deadlines-ben@group.calendar.google.com',
} as const;

export const DEMO_FOLDERS: Record<Role, string> = { A: 'demo-folder-asha', B: 'demo-folder-ben' };
/** The "IDs" subfolder inside each person's documents folder. */
export const DEMO_IDS_FOLDERS: Record<Role, string> = { A: 'demo-folder-asha-ids', B: 'demo-folder-ben-ids' };

export interface DemoLogEntry {
  at: ISOTimestamp; by: Role; action: 'insert' | 'patch' | 'delete' | 'recreate' | 'paused';
  taskId: string | null; recipient: Role | null; eventId: string | null; detail: string;
}

export interface DemoState {
  version: 1;
  seededAt: ISOTimestamp;
  viewAs: Role;
  signedIn: boolean;
  /** Epoch seconds of each person's demo "sign-in". */
  authTime: Record<Role, number>;
  profiles: Record<Role, UserProfile>;
  household: Household;
  categories: Category[];
  tasks: Task[];
  documents: DocumentRecord[];
  log: DemoLogEntry[];
  calendar: DemoCalendarState;
  drive: DemoDriveState;
}

const iso = (d: Date) => d.toISOString();
const minus = (now: Date, days: number, hours = 0) => new Date(now.getTime() - (days * 24 + hours) * 3_600_000);
const evId = (name: string) => base32hexEncode(`demo:${name}`);

function profiles(now: Date): Record<Role, UserProfile> {
  const base = (role: Role): UserProfile => defaultProfile({
    uid: DEMO_PEOPLE[role].uid, role, email: DEMO_PEOPLE[role].email, displayName: DEMO_PEOPLE[role].name, timeZone: DEMO_ZONE, now: iso(minus(now, 30)),
  });
  const checks = { consentInProduction: true, sharesAccepted: true, phoneNotifications: true, passkey: true, inactiveAccountManager: true };
  return {
    A: {
      ...base('A'), primaryCalendarId: DEMO_CALENDARS.A, extraCalendarIds: [DEMO_CALENDARS.aWork],
      deadlinesCalendarId: DEMO_CALENDARS.deadlinesA, docsFolderId: DEMO_FOLDERS.A, phoneCalendarApp: 'google',
      lastTestPopupConfirmedAt: iso(minus(now, 20)), setupChecks: { ...checks },
    },
    B: {
      ...base('B'), primaryCalendarId: DEMO_CALENDARS.B, extraCalendarIds: [DEMO_CALENDARS.bGym], deadlinesCalendarId: DEMO_CALENDARS.deadlinesB,
      docsFolderId: DEMO_FOLDERS.B, phoneCalendarApp: 'apple', lastTestPopupConfirmedAt: iso(minus(now, 18)), setupChecks: { ...checks },
    },
  };
}

function household(): Household {
  return {
    ...DEFAULT_HOUSEHOLD, renewalLeadDays: { ...DEFAULT_HOUSEHOLD.renewalLeadDays },
    oursCalendarId: DEMO_CALENDARS.ours, oursCalendarOwner: 'A', idStorageMode: 'drive', vaultName: null, vaultUrl: null,
  };
}

interface TaskSeed {
  id: string; title: string; list: Task['list']; assignees?: Role[]; cat?: [string, string?]; due?: number | null; time?: string;
  notes?: string; by: Role; doneBy?: Role; doneDaysAgo?: number; createdDaysAgo: number;
}

function tasks(now: Date, today: ISODate): Task[] {
  const seeds: TaskSeed[] = [
    { id: 'demo-task-boiler', title: 'Book the boiler service', list: 'ours', assignees: ['A', 'B'], cat: ['Home', 'Repairs'], due: -3, by: 'A', createdDaysAgo: 12, notes: 'The engineer needs a weekday morning. Ask about the radiator in the hall too.' },
    { id: 'demo-task-gp', title: 'Call the GP about blood test results', list: 'B', cat: ['Health', 'Appointments'], due: -1, by: 'B', createdDaysAgo: 6 },
    { id: 'demo-task-council', title: 'Pay the council tax', list: 'A', cat: ['Money', 'Bills'], due: 0, time: '17:00', by: 'A', createdDaysAgo: 9 },
    { id: 'demo-task-prescription', title: 'Collect prescription', list: 'A', cat: ['Health', 'Medication'], due: 0, by: 'A', createdDaysAgo: 2 },
    { id: 'demo-task-gutters', title: 'Clear the gutters', list: 'ours', assignees: ['B'], cat: ['Home', 'Garden'], due: 2, by: 'A', createdDaysAgo: 5 },
    { id: 'demo-task-savings', title: 'Move money into the holiday savings', list: 'ours', assignees: ['A', 'B'], cat: ['Money', 'Savings'], due: 5, time: '18:00', by: 'B', createdDaysAgo: 4 },
    { id: 'demo-task-mot', title: 'Book the MOT for the car', list: 'B', cat: ['Admin', 'Appointments'], due: 6, by: 'B', createdDaysAgo: 3 },
    { id: 'demo-task-bathroom', title: 'Deep clean the bathroom', list: 'ours', assignees: ['A'], cat: ['Home', 'Cleaning'], due: null, by: 'B', createdDaysAgo: 7 },
    { id: 'demo-task-presents', title: 'Plan the Christmas presents', list: 'ours', assignees: ['A', 'B'], due: null, by: 'A', createdDaysAgo: 8, notes: 'Budget first, then a list per family.' },
    { id: 'demo-task-photos', title: 'Back up phone photos', list: 'B', due: null, by: 'B', createdDaysAgo: 15 },
    { id: 'demo-task-energy', title: 'Switch energy supplier', list: 'ours', assignees: ['A', 'B'], cat: ['Money', 'Bills'], due: -4, by: 'A', doneBy: 'B', doneDaysAgo: 2, createdDaysAgo: 20 },
    { id: 'demo-task-shelf', title: 'Put up the bathroom shelf', list: 'A', cat: ['Home', 'Repairs'], due: null, by: 'A', doneBy: 'A', doneDaysAgo: 1, createdDaysAgo: 10 },
  ];
  const out: Task[] = [];
  seeds.forEach((s, i) => {
    const input: NewTaskInput = {
      title: s.title, notes: s.notes ?? '', list: s.list, assignees: s.assignees ?? (s.list === 'ours' ? ['A', 'B'] : [s.list]),
      categoryId: s.cat ? starterCategoryId(s.cat[0], s.cat[1]) : null,
      dueDate: s.due == null ? null : addDays(today, s.due), dueTime: s.due == null ? null : s.time ?? null,
      timeZone: DEMO_ZONE, sourceDocId: null, sortOrder: i + 1,
    };
    const created = iso(minus(now, s.createdDaysAgo));
    let t = buildTask(input, s.by, created, out, s.id);
    if (s.doneBy) {
      const doneAt = iso(minus(now, s.doneDaysAgo ?? 0, 3));
      t = { ...t, status: 'done', completedAt: doneAt, completedBy: s.doneBy, updatedAt: doneAt, alerts: {} };
    }
    out.push(t);
  });
  return out;
}

function documents(now: Date, today: ISODate): { docs: DocumentRecord[]; files: DemoDriveFile[] } {
  const created = (days: number) => iso(minus(now, days));
  const input = (x: Partial<NewDocumentInput> & Pick<NewDocumentInput, 'title' | 'docType' | 'holder' | 'location'>): NewDocumentInput => ({
    isIdentity: false, categoryId: starterCategoryId('Admin', 'Documents'), link: null, driveFileId: null, driveOwner: null,
    expiryDate: null, renewalLeadDays: null, renewalTaskId: null, lostOrStolenNote: '', ...x,
  });
  const docs = [
    buildDocument(input({
      title: 'Asha – Passport', docType: 'passport', isIdentity: true, holder: 'A', location: 'drive',
      link: demoWebViewLink('demo-file-passport'), driveFileId: 'demo-file-passport', driveOwner: 'A', expiryDate: addDays(today, 300),
      lostOrStolenNote: 'Report it lost on GOV.UK straight away, then tell the bank. Original kept in the document box.',
    }), 'A', created(40), 'demo-doc-passport'),
    buildDocument(input({
      title: 'Ben – Driving licence', docType: 'drivingLicence', isIdentity: true, holder: 'B', location: 'drive',
      link: demoWebViewLink('demo-file-licence'), driveFileId: 'demo-file-licence', driveOwner: 'B', expiryDate: addDays(today, 430),
      lostOrStolenNote: 'Report it lost to the DVLA online and order a replacement.',
    }), 'B', created(38), 'demo-doc-licence'),
    buildDocument(input({
      title: 'Flat lease', docType: 'lease', holder: 'both', location: 'drive',
      link: demoWebViewLink('demo-file-lease'), driveFileId: 'demo-file-lease', driveOwner: 'A', expiryDate: addDays(today, 150),
      lostOrStolenNote: 'The letting agent keeps the signed original.',
    }), 'A', created(35), 'demo-doc-lease'),
    buildDocument(input({
      title: 'Home insurance', docType: 'insurance', holder: 'both', location: 'drive', categoryId: starterCategoryId('Money', 'Insurance'),
      link: demoWebViewLink('demo-file-insurance'), driveFileId: 'demo-file-insurance', driveOwner: 'B', expiryDate: addDays(today, 35),
      lostOrStolenNote: 'Claims line is on the insurer’s website.',
    }), 'B', created(30), 'demo-doc-insurance'),
  ];
  const folder = (role: Role, days: number): DemoDriveFile => ({
    id: DEMO_FOLDERS[role], name: `Documents · ${DEMO_PEOPLE[role].name}`, mimeType: 'application/vnd.google-apps.folder', size: null,
    parents: [], owner: role, appProperties: { hdKind: 'folder' }, trashed: false, createdTime: created(days),
    permissions: [
      { id: `perm-owner-${role}`, type: 'user', role: 'owner', emailAddress: DEMO_PEOPLE[role].email },
      { id: `perm-reader-${role}`, type: 'user', role: 'reader', emailAddress: DEMO_PEOPLE[role === 'A' ? 'B' : 'A'].email },
    ],
  });
  const idsFolder = (role: Role, days: number): DemoDriveFile => ({
    id: DEMO_IDS_FOLDERS[role], name: 'IDs', mimeType: 'application/vnd.google-apps.folder', size: null,
    parents: [DEMO_FOLDERS[role]], owner: role, appProperties: { hdKind: 'subfolder' }, trashed: false, createdTime: created(days),
    permissions: [
      { id: `perm-owner-${role}`, type: 'user', role: 'owner', emailAddress: DEMO_PEOPLE[role].email },
      { id: `perm-reader-ids-${role}`, type: 'user', role: 'reader', emailAddress: DEMO_PEOPLE[role === 'A' ? 'B' : 'A'].email },
    ],
  });
  const file = (id: string, name: string, role: Role, docId: string, type: string, size: number, days: number, opts: { holder?: string; parent?: string } = {}): DemoDriveFile => ({
    id, name, mimeType: 'application/pdf', size, parents: [opts.parent ?? DEMO_FOLDERS[role]], owner: role, trashed: false, createdTime: created(days),
    appProperties: { hdDocId: docId, hdType: type, hdHolder: opts.holder ?? 'both' },
    permissions: [{ id: `perm-owner-${role}`, type: 'user', role: 'owner', emailAddress: DEMO_PEOPLE[role].email }],
  });
  const year = Number(today.slice(0, 4));
  return {
    docs,
    files: [
      folder('A', 45), folder('B', 44), idsFolder('A', 45), idsFolder('B', 44),
      file('demo-file-passport', `Asha – Passport – ${year}`, 'A', 'demo-doc-passport', 'passport', 912_455, 40, { holder: 'A', parent: DEMO_IDS_FOLDERS.A }),
      file('demo-file-licence', `Ben – Driving licence – ${year}`, 'B', 'demo-doc-licence', 'drivingLicence', 644_020, 38, { holder: 'B', parent: DEMO_IDS_FOLDERS.B }),
      file('demo-file-lease', `Shared – Lease – ${year}`, 'A', 'demo-doc-lease', 'lease', 482_133, 35),
      file('demo-file-insurance', `Shared – Home insurance – ${year}`, 'B', 'demo-doc-insurance', 'insurance', 1_204_771, 30),
    ],
  };
}

function calendars(): DemoCalendarMeta[] {
  const deadlineReminders: DemoCalendarMeta['defaultReminders'] = [{ method: 'popup', minutes: 0 }, { method: 'popup', minutes: 1440 }, { method: 'email', minutes: 1440 }];
  return [
    { id: DEMO_CALENDARS.A, summary: DEMO_PEOPLE.A.email, owner: 'A', kind: 'primary', timeZone: DEMO_ZONE, defaultReminders: [{ method: 'popup', minutes: 10 }] },
    { id: DEMO_CALENDARS.aWork, summary: 'Asha · Work', owner: 'A', kind: 'extra', timeZone: DEMO_ZONE, defaultReminders: [{ method: 'popup', minutes: 10 }] },
    { id: DEMO_CALENDARS.B, summary: DEMO_PEOPLE.B.email, owner: 'B', kind: 'primary', timeZone: DEMO_ZONE, defaultReminders: [{ method: 'popup', minutes: 30 }] },
    { id: DEMO_CALENDARS.bGym, summary: 'Ben · Gym', owner: 'B', kind: 'extra', timeZone: DEMO_ZONE, defaultReminders: [{ method: 'popup', minutes: 30 }] },
    { id: DEMO_CALENDARS.ours, summary: 'Ours', owner: 'A', kind: 'ours', timeZone: DEMO_ZONE, defaultReminders: [{ method: 'popup', minutes: 60 }] },
    { id: DEMO_CALENDARS.deadlinesA, summary: `Deadlines · ${DEMO_PEOPLE.A.name}`, owner: 'A', kind: 'deadlines', timeZone: DEMO_ZONE, defaultReminders: deadlineReminders },
    { id: DEMO_CALENDARS.deadlinesB, summary: `Deadlines · ${DEMO_PEOPLE.B.name}`, owner: 'B', kind: 'deadlines', timeZone: DEMO_ZONE, defaultReminders: deadlineReminders },
  ];
}

function events(now: Date, today: ISODate): Record<string, RawEvent[]> {
  const stamp = iso(minus(now, 14));
  const base = (calId: string, name: string, summary: string, extra: Partial<RawEvent>): RawEvent => {
    const id = extra.id ?? evId(name);
    return {
      id, status: 'confirmed', summary, start: {}, end: {}, iCalUID: `${id}@google.com`,
      htmlLink: `https://calendar.google.com/calendar/event?eid=demo-${id}`, organizer: { email: calId }, eventType: 'default',
      created: stamp, updated: stamp, ...extra,
    };
  };
  const timed = (calId: string, name: string, summary: string, day: number, time: string, minutes: number, extra: Partial<RawEvent> = {}): RawEvent => {
    const s = zonedToInstant(addDays(today, day), time, DEMO_ZONE);
    const e = new Date(Date.parse(s) + minutes * 60_000).toISOString();
    return base(calId, name, summary, { start: { dateTime: s, timeZone: DEMO_ZONE }, end: { dateTime: e, timeZone: DEMO_ZONE }, ...extra });
  };
  const allDay = (calId: string, name: string, summary: string, day: number, days: number, extra: Partial<RawEvent> = {}): RawEvent =>
    base(calId, name, summary, { start: { date: addDays(today, day) }, end: { date: addDays(today, day + days) }, transparency: 'transparent', ...extra });
  const who = (role: Role, responseStatus: RawAttendee['responseStatus'], organizer = false): RawAttendee =>
    ({ email: DEMO_PEOPLE[role].email, displayName: DEMO_PEOPLE[role].name, responseStatus, ...(organizer ? { organizer: true } : {}) });

  // Weekly series on Asha's calendar; one instance (next week) is shown in Ours by its own flag.
  const yoga = timed(DEMO_CALENDARS.A, 'yoga', 'Yoga class', -12, '18:30', 60, {
    recurrence: ['RRULE:FREQ=WEEKLY;COUNT=12'], location: 'Riverside studio',
  });
  const flaggedInstance = expandSeries(yoga, DEMO_ZONE)[3];
  const yogaException: RawEvent[] = flaggedInstance
    ? [{ ...flaggedInstance, description: 'Ben is coming along to this one.', extendedProperties: { private: { showOnShared: '1' } } }]
    : [];

  // One invitation, two copies: same id and iCalUID on both primaries (Google keeps one per attendee).
  const dinner = (calId: string) => timed(calId, 'mums-dinner', "Dinner at Mum's", 6, '18:30', 180, {
    organizer: { email: DEMO_PEOPLE.A.email, displayName: DEMO_PEOPLE.A.name },
    attendees: [who('A', 'accepted', true), who('B', 'accepted')], location: '12 Orchard Lane',
  });

  return {
    [DEMO_CALENDARS.A]: [
      timed(DEMO_CALENDARS.A, 'dentist', 'Dentist check-up', 2, '10:00', 45, { location: 'Smile Dental, High Street' }),
      timed(DEMO_CALENDARS.A, 'priya', 'Dinner with Priya', 4, '19:30', 120),
      yoga,
      ...yogaException,
      dinner(DEMO_CALENDARS.A),
      allDay(DEMO_CALENDARS.A, 'lisbon', 'Asha in Lisbon (work trip)', 9, 3, {
        description: 'Flights booked. Back late on the last day.', extendedProperties: { private: { showOnShared: '1' } },
      }),
    ],
    [DEMO_CALENDARS.aWork]: [
      timed(DEMO_CALENDARS.aWork, 'qreview', 'Quarterly review', 1, '14:00', 60),
      timed(DEMO_CALENDARS.aWork, 'teamlunch', 'Team lunch', 8, '12:30', 60),
    ],
    [DEMO_CALENDARS.B]: [
      timed(DEMO_CALENDARS.B, 'football', 'Five-a-side football', 3, '19:00', 90, { location: 'Leisure centre, pitch 2' }),
      timed(DEMO_CALENDARS.B, 'physio', 'Physio', 5, '08:30', 45),
      timed(DEMO_CALENDARS.B, 'private', 'Therapy session', 7, '17:00', 50, { visibility: 'private', description: 'Private notes' }),
      dinner(DEMO_CALENDARS.B),
      timed(DEMO_CALENDARS.B, 'alumni', 'Alumni drinks', 10, '19:00', 180, {
        organizer: { email: 'sam.taylor@example.org', displayName: 'Sam Taylor' },
        attendees: [{ email: 'sam.taylor@example.org', displayName: 'Sam Taylor', responseStatus: 'accepted', organizer: true }, who('B', 'declined')],
      }),
      timed(DEMO_CALENDARS.B, 'haircut', 'Haircut', 12, '11:00', 30),
    ],
    [DEMO_CALENDARS.bGym]: [
      timed(DEMO_CALENDARS.bGym, 'gym-legs', 'Gym: legs', 1, '07:00', 60, { location: 'Pure Gym' }),
      timed(DEMO_CALENDARS.bGym, 'gym-swim', 'Swim', 4, '07:30', 45, { location: 'Leisure centre pool' }),
      timed(DEMO_CALENDARS.bGym, 'gym-upper', 'Gym: upper body', 8, '07:00', 60, { location: 'Pure Gym' }),
    ],
    [DEMO_CALENDARS.ours]: [
      timed(DEMO_CALENDARS.ours, 'cinema', 'Cinema night', -3, '19:30', 150),
      timed(DEMO_CALENDARS.ours, 'agent', 'Call with the letting agent', 0, '12:30', 30, { description: 'About renewing the lease. Notes in the lease document.' }),
      timed(DEMO_CALENDARS.ours, 'grocery', 'Grocery delivery', 1, '08:00', 60),
      timed(DEMO_CALENDARS.ours, 'plumber', 'Plumber: boiler service', 3, '13:00', 120, { location: 'Home' }),
      allDay(DEMO_CALENDARS.ours, 'peaks', 'Weekend away: Peak District', 11, 3, { location: 'Castleton' }),
    ],
    [DEMO_CALENDARS.deadlinesA]: [],
    [DEMO_CALENDARS.deadlinesB]: [],
  };
}

/** A complete fresh demo state relative to `now` (Asha signed in). */
export function seedDemoState(now: Date): DemoState {
  const today = todayISO(DEMO_ZONE, now);
  const people = profiles(now);
  const hh = household();
  const categories = starterCategorySeed(iso(minus(now, 45)), 'A');
  const taskList = tasks(now, today);
  const { docs, files } = documents(now, today);
  // Exactly one renewal to-do per document with an expiry date, built by the same domain logic the app uses.
  const docsWithRenewals = docs.map((d) => {
    const input = renewalTaskFor(d, hh, people, categories);
    if (!input) return d;
    const t = buildTask(input, d.createdBy, d.createdAt, taskList, `demo-task-renew-${d.id.replace(/^demo-doc-/, '')}`);
    taskList.push(t);
    return { ...d, renewalTaskId: t.id };
  });
  const authTime = Math.floor(now.getTime() / 1000);
  return {
    version: 1,
    seededAt: iso(now),
    viewAs: 'A',
    signedIn: true,
    authTime: { A: authTime, B: authTime },
    profiles: people,
    household: hh,
    categories,
    tasks: taskList,
    documents: docsWithRenewals,
    log: [],
    calendar: { calendars: calendars(), events: events(now, today) },
    drive: { files },
  };
}
