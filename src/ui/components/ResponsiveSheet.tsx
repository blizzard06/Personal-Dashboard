/**
 * Bottom sheet on phones (Drawer position="bottom"), centred Modal on desktop (≥900px).
 * Use for every editor/sheet (TaskEditor, EventSheet, AddDocumentSheet, ConfirmSheet).
 * - Phone sheets size to their content (up to 92dvh), so short sheets keep their actions low,
 *   within thumb reach.
 * - The close (X) button is named "Close" and is a 44 px target.
 * - `dirty`: tapping outside, Escape or X asks "Discard your changes?" instead of losing input.
 *   `closeOnEscape={false}` while an inner picker is open, so Escape only closes the picker.
 * - <SheetFooter> keeps Save / Cancel visible at the bottom of long editors.
 */
import { Button, Drawer, Group, Modal, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useEffect, useState, type ReactNode } from 'react';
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

export function ResponsiveSheet({
  opened, onClose, title, children, size = 'md', dirty = false, discardTitle = 'Discard your changes?', closeOnEscape = true,
}: ResponsiveSheetProps) {
  const desktop = useIsDesktop();
  const [asking, setAsking] = useState(false);
  useEffect(() => { if (!opened) setAsking(false); }, [opened]);
  const requestClose = () => {
    if (dirty) setAsking(true);
    else onClose();
  };

  const discard = (
    <Modal opened={asking} onClose={() => setAsking(false)} title={discardTitle} size="sm" centered zIndex={400} closeButtonProps={closeButtonProps}>
      <Text size="sm" mb="md">What you typed will be lost.</Text>
      <Group justify="flex-end" gap="sm">
        <Button variant="default" mih={44} onClick={() => setAsking(false)} data-autofocus>Keep editing</Button>
        <Button color="red" mih={44} onClick={() => { setAsking(false); onClose(); }}>Discard</Button>
      </Group>
    </Modal>
  );

  if (desktop) {
    return (
      <>
        <Modal opened={opened} onClose={requestClose} title={title} size={size} closeOnEscape={closeOnEscape && !asking} closeButtonProps={closeButtonProps}>
          {children}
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
        closeOnEscape={closeOnEscape && !asking}
        closeButtonProps={closeButtonProps}
        styles={{
          // flex-basis auto + height auto: the sheet is as tall as its content (max 92dvh).
          content: { flex: '0 0 100%', width: '100%', height: 'auto', maxHeight: '92dvh', borderTopLeftRadius: 12, borderTopRightRadius: 12 },
          body: { paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' },
        }}
      >
        {children}
      </Drawer>
      {discard}
    </>
  );
}

/** Sticky action row at the bottom of a long sheet: Cancel + primary, right-aligned, always visible. */
export function SheetFooter({ children }: { children: ReactNode }) {
  return (
    <Group
      justify="flex-end"
      gap="sm"
      wrap="nowrap"
      style={{
        position: 'sticky', bottom: 'calc(-16px - env(safe-area-inset-bottom))', zIndex: 2,
        background: v('surface'), borderTop: `1px solid ${v('border')}`,
        margin: '0 calc(-1 * var(--mantine-spacing-md))', padding: '12px var(--mantine-spacing-md) calc(12px + env(safe-area-inset-bottom))',
      }}
    >
      {children}
    </Group>
  );
}
