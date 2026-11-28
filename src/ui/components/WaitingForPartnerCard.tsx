/** Shown where the partner hasn't finished setup yet ("Ben won't be reminded until they finish setup"). */
import { Alert } from '@mantine/core';
import type { ReactNode } from 'react';

export interface WaitingForPartnerCardProps {
  partnerName: string;
  /** What is waiting, e.g. "reminders", "their calendar". Default: "setup". */
  what?: string;
  children?: ReactNode;
}

export function WaitingForPartnerCard({ partnerName, what, children }: WaitingForPartnerCardProps) {
  return (
    <Alert variant="light" color="duo" title={`Waiting for ${partnerName}`} role="status">
      {children ?? (what
        ? `${partnerName} hasn't finished setup yet, so ${what} will appear once they do.`
        : `${partnerName} hasn't finished setup yet. Everything here will update once they do.`)}
    </Alert>
  );
}
