/**
 * Bottom sheet on phones (Drawer position="bottom"), centred Modal on desktop (≥900px).
 * Use for every editor/sheet (TaskEditor, EventSheet, AddDocumentSheet, ConfirmSheet).
 */
import { Drawer, Modal } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import type { ReactNode } from 'react';
import { DESKTOP_QUERY } from '../theme';

export interface ResponsiveSheetProps {
  opened: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  /** Desktop modal width. */
  size?: string | number;
}

export function useIsDesktop(): boolean {
  return useMediaQuery(DESKTOP_QUERY, false) ?? false;
}

export function ResponsiveSheet({ opened, onClose, title, children, size = 'md' }: ResponsiveSheetProps) {
  const desktop = useIsDesktop();
  if (desktop) {
    return (
      <Modal opened={opened} onClose={onClose} title={title} size={size}>
        {children}
      </Modal>
    );
  }
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      title={title}
      position="bottom"
      size="auto"
      radius="md"
      styles={{
        content: { maxHeight: '92dvh', borderTopLeftRadius: 12, borderTopRightRadius: 12 },
        body: { paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' },
      }}
    >
      {children}
    </Drawer>
  );
}
