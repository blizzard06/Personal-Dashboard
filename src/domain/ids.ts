/**
 * Identifiers. OWNER: alerts-builder.
 * - New document ids: crypto.randomUUID().
 * - Alert event ids: deterministic base32hex (RFC 4648 §7, lower-case, no padding) of
 *   `${taskId}:${role}:v${version}`. Google rules: chars a-v and 0-9 only, length 5–1024.
 */
import type { Role } from './types';

/** A new random id for Firestore documents (tasks, categories, documents). */
export function newId(): string {
  return crypto.randomUUID();
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuv';

/** Lower-case base32hex encoding (no padding) of the UTF-8 bytes of `input`. */
export function base32hexEncode(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/** Deterministic Google event id for the alert of `taskId` for `role` at `version` (≥1). */
export function alertEventId(taskId: string, role: Role, version: number): string {
  return base32hexEncode(`${taskId}:${role}:v${version}`);
}

/** True when `id` satisfies Google's custom event id rules. */
export function isValidGoogleEventId(id: string): boolean {
  return /^[a-v0-9]{5,1024}$/.test(id);
}
