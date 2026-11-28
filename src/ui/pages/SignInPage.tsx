/**
 * Sign-in — route /signin (also shown by the auth gate). OWNER: ui-docs-setup-builder.
 * Rendered OUTSIDE AppLayout (no session yet). One "Sign in with Google" button and a calm
 * explanation. Sign-in asks Google only for your name and email (no warning screen here).
 * In-app browsers (WhatsApp, Instagram, Gmail…) block Google sign-in, so they get a hint first.
 */
import { Alert, Button, Center, Stack, Text, Title } from '@mantine/core';
import { IconBrandGoogle } from '@tabler/icons-react';
import { useState } from 'react';
import { useSession } from '../../state/useSession';
import { localDataFlags } from '../../services/localDataFlags';
import { DemoPill } from '../layout/DemoPill';

/** Common in-app browsers where Google blocks OAuth (disallowed_useragent). */
export function isInAppBrowser(ua: string): boolean {
  return /FBAN|FBAV|Instagram|WhatsApp|Line\/|Snapchat|LinkedInApp|GSA\/|; wv\)|Twitter|MicroMessenger/i.test(ua);
}

export function SignInPage() {
  const { signIn } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revoked] = useState(() => localDataFlags.signedOutReason() === 'revoked');
  const [cacheLeft] = useState(() => localDataFlags.wipeFailed());
  let inApp = false;
  try { inApp = isInAppBrowser(navigator.userAgent); } catch { inApp = false; }

  const onSignIn = () => {
    setError(null);
    setBusy(true);
    localDataFlags.setSignedOutReason(null);
    // Called directly in the tap so the Google window can open.
    signIn()
      .catch((e: unknown) => {
        const msg = e instanceof Error && e.message ? e.message : '';
        setError(/popup|closed|cancel/i.test(msg)
          ? 'The Google window was closed before you finished. Tap the button to try again.'
          : `Sign-in didn't work${msg ? `: ${msg}` : ''}. Check your connection and try again.`);
      })
      .finally(() => setBusy(false));
  };

  return (
    <Center mih="100dvh" p="md">
      <Stack gap="lg" maw={380} w="100%" align="center" ta="center">
        <DemoPill />
        <Title order={1}>Duo Dashboard</Title>
        <Text c="dimmed">Your shared calendar, to-dos and documents, for the two of you.</Text>
        {revoked ? (
          <Alert color="blue" variant="light" title="You were signed out on this device" ta="left" w="100%">
            “Sign out other devices” was used on another device. Sign in again if this is your device.
          </Alert>
        ) : null}
        {cacheLeft ? (
          <Alert color="yellow" variant="light" title="Some data is still saved on this device" ta="left" w="100%">
            <Stack gap="xs" align="flex-start">
              <Text size="sm">Another tab of the dashboard was open, so its saved copy couldn't be removed. Close the other tabs, then reload this page.</Text>
              <Button variant="light" color="yellow" mih={44} onClick={() => window.location.reload()}>Reload</Button>
            </Stack>
          </Alert>
        ) : null}
        {inApp ? (
          <Alert color="yellow" variant="light" title="Open this in your browser" ta="left">
            Google doesn't allow sign-in inside apps like WhatsApp or Instagram. Open the dashboard in Safari or Chrome, or from its icon on your home screen.
          </Alert>
        ) : null}
        <Button size="md" mih={48} fullWidth leftSection={<IconBrandGoogle size={18} aria-hidden="true" />} onClick={onSignIn} loading={busy}>
          Sign in with Google
        </Button>
        {error ? <Alert color="red" variant="light" role="alert" ta="left" w="100%">{error}</Alert> : null}
        <Text size="sm" c="dimmed">
          Google asks only for your name and email address. Calendar and Drive are connected later, one at a time, when you first need them.
        </Text>
      </Stack>
    </Center>
  );
}
