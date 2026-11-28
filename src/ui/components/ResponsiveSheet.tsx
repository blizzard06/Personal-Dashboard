/**
 * Bottom sheet on phones (Drawer position="bottom"), centred Modal on desktop (≥900px).
 * Use for every editor/sheet (TaskEditor, EventSheet, AddDocumentSheet, ConfirmSheet).
 * - Phone sheets size to their content (up to 92dvh), so short sheets keep their actions low,
 *   within thumb reach.
 * - The close (X) button is named "Close" and is a 44 px target.
 * - `dirty`: tapping outside, Escape or X asks "Discard your changes?" instead of losing input.
 *   `closeOnEscape={false}` while an inner picker is open, so Escape only closes the picker.
 *   Escape is handled here (same on phone and desktop) and only by the top-most open sheet; on the
 *   discard question it means "Keep editing". Keep editing puts focus back in the sheet.
 * - The sheet header is not a second "banner" landmark next to the app's (role="none").
 * - <SheetFooter> keeps Save / Cancel visible at the bottom of long editors.
 */
import { Button, Drawer, Group, Modal, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { DESKTOP_QUERY, v } from '../theme';

export interface ResponsiveSheetProps {
  opened: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  /** Desktop modal width. */
  size?: string | number;
  /** Unsaved input: closing by tapping outside / Escape / X asks first. */
  dirty?: boolean;
  /** Title of the discard question, e.g. "Discard this to-do?". */
  discardTitle?: string;
  /** False while an inner picker is open (Escape then belongs to the picker). Default true. */
  closeOnEscape?: boolean;
}

export function useIsDesktop(): boolean {
  return useMediaQuery(DESKTOP_QUERY, false) ?? false;
}

const closeButtonProps = { 'aria-label': 'Close', size: 44 } as const;
/**
 * Mantine renders the sheet header as <header> inside role="dialog", which counts as a second
 * "banner" landmark next to the app header. Mark it role="none" once the sheet is mounted.
 */
function useHeaderNotBanner(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const fix = () => ref.current?.closest('[role="dialog"]')?.querySelectorAll('header').forEach((h) => h.setAttribute('role', 'none'));
    fix();
    const t = window.setTimeout(fix, 0);
    return () => window.clearTimeout(t);
  }, [ref, active]);
}

/** Open sheets, newest last: only the top one answers Escape. */
const openSheets: string[] = [];

const FOCUSABLE = 'input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ResponsiveSheet({
  opened, onClose, title, children, size = 'md', dirty = false, discardTitle = 'Discard your changes?', closeOnEscape = true,
}: ResponsiveSheetProps) {
  const desktop = useIsDesktop();
  const [asking, setAsking] = useState(false);
  const id = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const discardRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!opened) setAsking(false); }, [opened]);
  useHeaderNotBanner(bodyRef, opened);
  useHeaderNotBanner(discardRef, asking);
  const requestClose = () => {
    if (dirty) setAsking(true);
    else onClose();
  };
  const keepEditing = () => {
    setAsking(false);
    // Back into the sheet (not <body>), on its first field.
    window.setTimeout(() => bodyRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus(), 0);
  };

  // Escape, the same on phone and desktop (Mantine's own handler is off): the top sheet only; an
  // inner picker that handles Escape stops it first (closeOnEscape false / stopPropagation).
  const latest = useRef({ asking, closeOnEscape, requestClose, keepEditing });
  latest.current = { asking, closeOnEscape, requestClose, keepEditing };
  useEffect(() => {
    if (!opened) return;
    openSheets.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || openSheets[openSheets.length - 1] !== id) return;
      const l = latest.current;
      if (l.asking) {
        e.preventDefault();
        l.keepEditing();
      } else if (l.closeOnEscape) {
        e.preventDefault();
        l.requestClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = openSheets.lastIndexOf(id);
      if (i >= 0) openSheets.splice(i, 1);
    };
  }, [opened, id]);

  const discard = (
    <Modal
      opened={asking}
      onClose={keepEditing}
      title={discardTitle}
      size="sm"
      centered
      zIndex={400}
      closeOnEscape={false}
      closeButtonProps={closeButtonProps}
    >
      <div ref={discardRef}>
        <Text size="sm" mb="md">What you typed will be lost.</Text>
        <Group justify="flex-end" gap="sm">
          <Button variant="default" mih={44} onClick={keepEditing} data-autofocus>Keep editing</Button>
          <Button color="red" mih={44} onClick={() => { setAsking(false); onClose(); }}>Discard</Button>
        </Group>
      </div>
    </Modal>
  );

  const body = <div ref={bodyRef}>{children}</div>;
  if (desktop) {
    return (
      <>
        <Modal opened={opened} onClose={requestClose} title={title} size={size} closeOnEscape={false} closeButtonProps={closeButtonProps}>
          {body}
        </Modal>
        {discard}
      </>
    );
  }
  return (
    <>
      <Drawer
        opened={opened}
        onClose={requestClose}
        title={title}
        position="bottom"
        size="auto"
        radius="md"
        closeOnEscape={false}
        closeButtonProps={closeButtonProps}
        styles={{
          // A flex column: header and body; the body scrolls, so the sticky footer sits at the
          // very bottom of the visible sheet (max 92dvh) and is never cut off.
          content: {
            flex: '0 0 100%', width: '100%', height: 'auto', maxHeight: '92dvh', borderTopLeftRadius: 12, borderTopRightRadius: 12,
            display: 'flex', flexDirection: 'column', overflow: 'hidden',
          },
          header: { flex: 'none' },
          body: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' },
        }}
      >
        {body}
      </Drawer>
      {discard}
    </>
  );
}

/**
 * Sticky action row at the bottom of a long sheet: Cancel + primary, right-aligned, always visible.
 * It sticks at bottom 0 of the scrolling sheet and carries the safe-area padding itself; a sheet
 * body that holds a footer drops its own bottom padding (global.css), so nothing shows below it and
 * the buttons are never pushed off-screen.
 */
export function SheetFooter({ children }: { children: ReactNode }) {
  return (
    <Group
      justify="flex-end"
      gap="sm"
      wrap="nowrap"
      className="duo-sheet-footer"
      style={{
        position: 'sticky', bottom: 0, zIndex: 2,
        background: v('surface'), borderTop: `1px solid ${v('border')}`,
        margin: '0 calc(-1 * var(--mantine-spacing-md))',
        padding: '12px var(--mantine-spacing-md) calc(12px + env(safe-area-inset-bottom))',
      }}
    >
      {children}
    </Group>
  );
}
