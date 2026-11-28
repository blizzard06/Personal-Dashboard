#!/usr/bin/env node
// Renders firestore.rules from firestore.rules.template, filling the allowlist from .env or the
// environment (ALLOWED_UIDS, ALLOWED_EMAILS; comma-separated, person A first). OWNER: data-builder.
//   node scripts/render-rules.mjs               → reads .env (+ env vars, which win), writes firestore.rules
//   node scripts/render-rules.mjs --bootstrap   → first sign-ins only: UIDs not known yet, so the
//                                                 rules allow ONLY your own users/{uid} profile, by email
//   node scripts/render-rules.mjs --test        → fixed test identities (tests/rules use the same values)
//   --out <file>                                → write somewhere else (default: firestore.rules)
// firestore.rules contains the real allowlist and is git-ignored. Exported renderRules() is used by
// the rules tests.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const TEST_ALLOWLIST = Object.freeze({
  uids: Object.freeze(['uid-asha', 'uid-ben']),
  emails: Object.freeze(['asha@example.com', 'ben@example.com']),
});

/** Minimal .env parser: KEY=value lines, optional quotes, # comments. */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let val = m[2];
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[m[1]] = val;
  }
  return out;
}

/** Splits a comma/space/semicolon separated list. */
export function splitList(raw) {
  return String(raw ?? '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
}

const UID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const literal = (items) => `[${items.map((s) => `'${s}'`).join(', ')}]`;

/**
 * Pure: template text + allowlist → rules text. Throws on bad input (never emits a rules file
 * that could let a third person in, e.g. with a quote-injected value).
 * @param {string} template
 * @param {{ uids: readonly string[]; emails: readonly string[]; bootstrap?: boolean }} allow
 */
export function renderRules(template, { uids, emails, bootstrap = false }) {
  const mails = emails.map((e) => e.trim().toLowerCase());
  if (mails.length !== 2) throw new Error('ALLOWED_EMAILS needs exactly two addresses (person A first, then B).');
  if (!mails.every((e) => EMAIL_RE.test(e))) throw new Error('ALLOWED_EMAILS contains an invalid address.');
  if (mails[0] === mails[1]) throw new Error('ALLOWED_EMAILS lists the same address twice.');
  let ids = uids.map((u) => u.trim());
  if (bootstrap) {
    ids = [];
  } else {
    if (ids.length !== 2) {
      throw new Error('ALLOWED_UIDS needs exactly two Firebase UIDs (A first). Before you know them, render with --bootstrap.');
    }
    if (!ids.every((u) => UID_RE.test(u))) throw new Error('ALLOWED_UIDS contains an invalid UID.');
    if (ids[0] === ids[1]) throw new Error('ALLOWED_UIDS lists the same UID twice.');
  }
  for (const ph of ['__ALLOWED_UIDS__', '__ALLOWED_EMAILS__', '__BOOTSTRAP__']) {
    if (!template.includes(ph)) throw new Error(`Template is missing the ${ph} placeholder.`);
  }
  return template
    .replaceAll('__ALLOWED_UIDS__', literal(ids))
    .replaceAll('__ALLOWED_EMAILS__', literal(mails))
    .replaceAll('__BOOTSTRAP__', bootstrap ? 'true' : 'false');
}

/** Reads the allowlist from .env (if present) overlaid with process.env. */
export function allowlistFromEnv(envFileText, env) {
  const merged = { ...(envFileText ? parseEnv(envFileText) : {}), ...env };
  return { uids: splitList(merged.ALLOWED_UIDS), emails: splitList(merged.ALLOWED_EMAILS) };
}

function argValue(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function main(args) {
  const test = args.includes('--test');
  const bootstrap = args.includes('--bootstrap');
  const out = resolve(root, argValue(args, '--out') ?? 'firestore.rules');
  const template = readFileSync(join(root, 'firestore.rules.template'), 'utf8');
  let allow;
  if (test) {
    allow = { uids: [...TEST_ALLOWLIST.uids], emails: [...TEST_ALLOWLIST.emails] };
  } else {
    const envPath = join(root, '.env');
    allow = allowlistFromEnv(existsSync(envPath) ? readFileSync(envPath, 'utf8') : '', process.env);
  }
  writeFileSync(out, renderRules(template, { ...allow, bootstrap }));
  const what = test ? 'test allowlist' : bootstrap ? 'BOOTSTRAP mode (own profile only) from .env' : 'allowlist from .env';
  console.log(`${out} written (${what}).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`rules:render failed: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}
