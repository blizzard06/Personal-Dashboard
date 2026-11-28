/**
 * Toast container. On phones the bottom container sits above the bottom tab bar (64 px + safe
 * area; global.css), so an Undo button never lands on top of a tab.
 */
import { Notifications } from '@mantine/notifications';

export function AppNotifications() {
  return <Notifications position="bottom-center" limit={3} />;
}
