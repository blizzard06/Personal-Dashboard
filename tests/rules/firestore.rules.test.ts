/**
 * Firestore security rules tests (emulator). OWNER: data-builder.
 * Run: npm run test:rules  (firebase emulators:exec --only firestore --project demo-duo ...)
 * The template is rendered in-process with fixed test values (same as render-rules.mjs --test).
 */
import { afterAll, beforeAll, describe, it } from 'vitest';
import { assertFails, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc } from 'firebase/firestore';
import template from '../../firestore.rules.template?raw';

export const TEST_UIDS = ['uid-asha', 'uid-ben'] as const;
export const TEST_EMAILS = ['asha@example.com', 'ben@example.com'] as const;

function render(t: string): string {
  const lit = (xs: readonly string[]) => `[${xs.map((x) => `'${x}'`).join(', ')}]`;
  return t.replaceAll('__ALLOWED_UIDS__', lit(TEST_UIDS)).replaceAll('__ALLOWED_EMAILS__', lit(TEST_EMAILS));
}

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-duo',
    firestore: { rules: render(template), host: '127.0.0.1', port: 8080 },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

describe('firestore rules (placeholder)', () => {
  it('denies unauthenticated reads', async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'tasks/any')));
  });
});
