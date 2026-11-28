/**
 * Matches the Google calendar list against the roles the dashboard needs (pure).
 * OWNER: ui-docs-setup-builder.
 * - My Deadlines: a calendar I own whose name contains "deadline" (prefers one with my name).
 * - Partner's Deadlines: a "deadline" calendar I don't own (prefers one with the partner's name).
 * - Ours: the household's saved id if still listed, else a calendar named "Ours" / "Home" /
 *   "Shared" / "Household" that I can write.
 * - Partner primary: the partner's saved primary id, else their email.
 * - Extra personal calendar candidates: every other calendar I own or can write.
 * Saved ids win over name matching, so re-running setup never silently changes a choice.
 */
import type { CalendarListEntry } from '../../services/backend';
import type { Household, UserProfile } from '../../domain/types';

export interface CalendarMatch {
  myPrimary: CalendarListEntry | null;
  myDeadlines: CalendarListEntry | null;
  partnerDeadlines: CalendarListEntry | null;
  ours: CalendarListEntry | null;
  partnerPrimary: CalendarListEntry | null;
  /** Calendars I own or can write that could count as mine (work, gym…). */
  extraCandidates: CalendarListEntry[];
  /** Pre-ticked extras: saved ones that are still listed. */
  extraSelected: string[];
}

const canWrite = (c: CalendarListEntry) => c.accessRole === 'owner' || c.accessRole === 'writer';
const canRead = (c: CalendarListEntry) => canWrite(c) || c.accessRole === 'reader';
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const firstName = (p: UserProfile | null) => (p?.displayName.trim().split(/\s+/)[0] ?? '').toLowerCase();
const isDeadlines = (c: CalendarListEntry) => norm(c.summary).includes('deadline');
const OURS_NAMES = ['ours', 'home', 'shared', 'household', 'us'];
const isOursName = (c: CalendarListEntry) => {
  const n = norm(c.summary).trim();
  return OURS_NAMES.some((w) => n === w || n.startsWith(`${w} `) || n.endsWith(` ${w}`) || n.includes(`${w} ·`) || n.includes(`· ${w}`));
};

function byId(list: CalendarListEntry[], id: string | null | undefined): CalendarListEntry | null {
  if (!id) return null;
  return list.find((c) => c.id === id) ?? null;
}

function preferName(cands: CalendarListEntry[], name: string): CalendarListEntry | null {
  if (cands.length === 0) return null;
  if (name) {
    const hit = cands.find((c) => norm(c.summary).includes(norm(name)));
    if (hit) return hit;
  }
  return cands[0] ?? null;
}

export function matchCalendars(
  list: CalendarListEntry[],
  ctx: { me: UserProfile | null; partner: UserProfile | null; household: Household | null; myEmail: string | null; partnerEmail: string | null },
): CalendarMatch {
  const myEmail = (ctx.myEmail ?? ctx.me?.email ?? '').toLowerCase();
  const partnerEmail = (ctx.partnerEmail ?? ctx.partner?.email ?? '').toLowerCase();

  const myPrimary = list.find((c) => c.primary) ?? byId(list, ctx.me?.primaryCalendarId) ?? byId(list, myEmail);

  const ownedDeadlines = list.filter((c) => isDeadlines(c) && c.accessRole === 'owner');
  const myDeadlines = byId(list, ctx.me?.deadlinesCalendarId) ?? preferName(ownedDeadlines, firstName(ctx.me));

  const otherDeadlines = list.filter((c) => isDeadlines(c) && c.accessRole !== 'owner' && c.id !== myDeadlines?.id);
  const partnerDeadlines = byId(list, ctx.partner?.deadlinesCalendarId) ?? preferName(otherDeadlines, firstName(ctx.partner));

  const oursCands = list.filter((c) => !c.primary && !isDeadlines(c) && canWrite(c) && isOursName(c));
  const ours = byId(list, ctx.household?.oursCalendarId) ?? oursCands[0] ?? null;

  const partnerPrimary = byId(list, ctx.partner?.primaryCalendarId) ?? (partnerEmail ? byId(list, partnerEmail) : null);

  const taken = new Set([myPrimary?.id, myDeadlines?.id, partnerDeadlines?.id, ours?.id, partnerPrimary?.id].filter((x): x is string => !!x));
  const partnerExtras = new Set(ctx.partner?.extraCalendarIds ?? []);
  const extraCandidates = list.filter((c) => !taken.has(c.id) && !c.primary && !isDeadlines(c) && canWrite(c) && !partnerExtras.has(c.id));
  const extraSelected = (ctx.me?.extraCalendarIds ?? []).filter((id) => extraCandidates.some((c) => c.id === id));

  return { myPrimary: myPrimary ?? null, myDeadlines, partnerDeadlines, ours, partnerPrimary, extraCandidates, extraSelected };
}

export { canRead, canWrite };
