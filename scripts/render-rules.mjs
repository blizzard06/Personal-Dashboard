#!/usr/bin/env node
// Renders firestore.rules from firestore.rules.template, filling the allowlist from .env
// (ALLOWED_UIDS, ALLOWED_EMAILS; comma-separated, A first). OWNER: data-builder (stub, working).
//   node scripts/render-rules.mjs            → reads .env, writes firestore.rules
//   node scripts/render-rules.mjs --test     → fixed test values (used by tests/rules)
// Exported renderRules() is used by the rules tests too.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const TEST_ALLOWLIST = {
  uids: ['uid-asha', 'uid-ben'],
  emails: ['asha@example.com', 'ben@example.com'],
};

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2];
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[m[1]] = val;
  }
  return out;
}

const list = (raw) => raw.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
const literal = (items) => `[${items.map((s) => `'${s.replace(/[\\']/g, '')}'`).join(', ')}]`;

/** Pure: template text + allowlist → rules text. Throws on bad input. */
export function renderRules(template, { uids, emails }) {
  if (uids.length !== 2 || emails.length !== 2) throw new Error('Need exactly two UIDs and two emails (A first, then B).');
  if (!emails.every((e) => /^[^@\s]+@[^@\s]+$/.test(e))) throw new Error('ALLOWED_EMAILS contains an invalid email.');
  return template
    .replaceAll('__ALLOWED_UIDS__', literal(uids))
    .replaceAll('__ALLOWED_EMAILS__', literal(emails.map((e) => e.toLowerCase())));
}

function main() {
  const test = process.argv.includes('--test');
  const template = readFileSync(join(root, 'firestore.rules.template'), 'utf8');
  let allow = TEST_ALLOWLIST;
  if (!test) {
    const envPath = join(root, '.env');
    const env = { ...(existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : {}), ...process.env };
    allow = { uids: list(env.ALLOWED_UIDS ?? ''), emails: list(env.ALLOWED_EMAILS ?? '') };
  }
  writeFileSync(join(root, 'firestore.rules'), renderRules(template, allow));
  console.log(`firestore.rules written (${test ? 'test allowlist' : 'from .env'}).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    console.error(`rules:render failed: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}
