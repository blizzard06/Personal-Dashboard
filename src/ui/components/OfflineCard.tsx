/** Shown in lists while offline. */
import { Alert } from '@mantine/core';

export function OfflineCard({ detail }: { detail?: string }) {
  return (
    <Alert variant="light" color="gray" title="You're offline" role="status">
      {detail ?? "Showing what's saved on this device. Changes you make will sync when you're back online."}
    </Alert>
  );
}
