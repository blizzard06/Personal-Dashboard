/**
 * To-dos view preferences in localStorage (view prefs only; every access in try/catch so a
 * private window or blocked storage just falls back to defaults). OWNER: ui-todos-builder.
 */
import type { ListId } from '../../domain/types';

const KEYS = {
  list: 'duo-todos-list',
  collapsed: 'duo-todos-collapsed',
  showCompleted: 'duo-todos-show-completed',
  recentCategories: 'duo-todos-recent-categories',
} as const;

const MAX_RECENTS = 4;

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: preference just isn't remembered */
  }
}

function readJson<T>(key: string, isT: (x: unknown) => x is T, fallback: T): T {
  const raw = read(key);
  if (raw == null) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isT(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

const isStringArray = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');

export function readListPref(): ListId | null {
  const v = read(KEYS.list);
  return v === 'A' || v === 'B' || v === 'ours' ? v : null;
}
export function writeListPref(list: ListId): void {
  write(KEYS.list, list);
}

export function readShowCompleted(): boolean {
  return read(KEYS.showCompleted) === '1';
}
export function writeShowCompleted(on: boolean): void {
  write(KEYS.showCompleted, on ? '1' : '0');
}

/** Category group keys the person collapsed. */
export function readCollapsed(): string[] {
  return readJson(KEYS.collapsed, isStringArray, []);
}
export function writeCollapsed(keys: string[]): void {
  write(KEYS.collapsed, JSON.stringify(keys.slice(0, 200)));
}

/** Most recently used category ids, newest first. */
export function readRecentCategories(): string[] {
  return readJson(KEYS.recentCategories, isStringArray, []).slice(0, MAX_RECENTS);
}
export function pushRecentCategory(id: string | null): void {
  if (!id) return;
  const next = [id, ...readRecentCategories().filter((x) => x !== id)].slice(0, MAX_RECENTS);
  write(KEYS.recentCategories, JSON.stringify(next));
}
