// Types for scripts/render-rules.mjs (used by tests/rules).
export declare const TEST_ALLOWLIST: { readonly uids: readonly string[]; readonly emails: readonly string[] };
export declare function parseEnv(text: string): Record<string, string>;
export declare function splitList(raw: string | undefined | null): string[];
export declare function renderRules(
  template: string,
  allow: { uids: readonly string[]; emails: readonly string[]; bootstrap?: boolean },
): string;
export declare function allowlistFromEnv(
  envFileText: string,
  env: Record<string, string | undefined>,
): { uids: string[]; emails: string[] };
