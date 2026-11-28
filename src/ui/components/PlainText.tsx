/**
 * Renders untrusted (Google-sourced) text safely: React text nodes only, line breaks kept, and
 * ONLY http/https URLs turned into links (rel="noopener noreferrer", new tab). Never HTML.
 */
import { Anchor, Text, type TextProps } from '@mantine/core';
import type { ReactNode } from 'react';

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const TRAILING = /[).,;:!?\]}]+$/;

/** Returns a safe http(s) href, or null. */
export function safeHttpUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Splits text into plain strings and {href,text} link parts. Exported for tests. */
export function splitLinks(text: string): (string | { href: string; text: string })[] {
  const out: (string | { href: string; text: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    let urlText = m[0];
    const trail = urlText.match(TRAILING)?.[0] ?? '';
    if (trail) urlText = urlText.slice(0, -trail.length);
    const href = safeHttpUrl(urlText);
    if (!href) continue;
    if (start > last) out.push(text.slice(last, start));
    out.push({ href, text: urlText });
    last = start + urlText.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export interface PlainTextProps extends Omit<TextProps, 'children'> {
  text: string | null | undefined;
  /** Turn http/https URLs into links (default true). */
  linkify?: boolean;
  /** Shown when text is empty. */
  fallback?: ReactNode;
  lineClamp?: number;
}

export function PlainText({ text, linkify = true, fallback = null, ...rest }: PlainTextProps) {
  if (!text) return <>{fallback}</>;
  const parts = linkify ? splitLinks(text) : [text];
  return (
    <Text className="duo-plain-text" {...rest}>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : (
          <Anchor key={i} href={p.href} target="_blank" rel="noopener noreferrer">
            {p.text}
          </Anchor>
        ),
      )}
    </Text>
  );
}
