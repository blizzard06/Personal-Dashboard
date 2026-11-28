/**
 * Mantine theme + ~12 CSS-variable design tokens, light and dark (shared).
 * Notion-like restraint: warm off-white surface, hairline borders, radius 8, almost no shadows,
 * one muted indigo-blue accent, fixed person colours always shown with initials.
 *
 * Use tokens in CSS as var(--duo-<name>), e.g. var(--duo-person-a). Names:
 * surface, surface-muted, border, text, text-muted, accent, person-a, person-b, shared, warning,
 * danger, focus (+ on-person = text colour on a person/shared badge).
 *
 * Contrast (WCAG 2.x, checked with a script at scaffold time):
 *   light  text-muted #66625A on surface #FBFAF7 = 5.82:1 (on surface-muted #F3F1EC 5.38:1)
 *          accent 6.44, person-a 5.01, person-b 5.56, warning 5.54, danger 6.26 (all on surface)
 *          white on person-a 5.23, on person-b 5.80, on accent 6.72
 *   dark   text-muted #A8A398 on surface #1B1A18 = 6.92:1 (on surface-muted #252321 6.23:1)
 *          accent 7.49, person-a 7.04, person-b 8.20, warning 8.39, danger 7.28
 *          #1B1A18 on person-a 7.04, on person-b 8.20, on accent 7.49
 */
import {
  createTheme, defaultVariantColorsResolver, parseThemeColor, type CSSVariablesResolver, type MantineColorsTuple, type MantineThemeOverride,
  type VariantColorsResolver,
} from '@mantine/core';
import type { Role } from '../domain/types';

export type TokenName =
  | 'surface' | 'surface-muted' | 'border' | 'text' | 'text-muted' | 'accent'
  | 'person-a' | 'person-b' | 'shared' | 'warning' | 'danger' | 'focus' | 'on-person' | 'success';

export const tokens: Record<'light' | 'dark', Record<TokenName, string>> = {
  light: {
    surface: '#FBFAF7', 'surface-muted': '#F3F1EC', border: '#E4E1DA', text: '#2E2C28', 'text-muted': '#66625A',
    accent: '#4655A8', 'person-a': '#B04F33', 'person-b': '#14716F', shared: '#4655A8',
    warning: '#8F5A00', danger: '#B3261E', focus: '#4655A8', 'on-person': '#FFFFFF', success: '#2B7A3D',
  },
  dark: {
    surface: '#1B1A18', 'surface-muted': '#252321', border: '#363431', text: '#ECEAE5', 'text-muted': '#A8A398',
    accent: '#9AA6EC', 'person-a': '#E58F72', 'person-b': '#5CC2BC', shared: '#9AA6EC',
    warning: '#E3AA4F', danger: '#F28B82', focus: '#AEB8F2', 'on-person': '#1B1A18', success: '#6FD08C',
  },
};

/** CSS var reference for a token. */
export const v = (name: TokenName): string => `var(--duo-${name})`;

/** CSS var for a person's colour; 'ours' → shared. */
export function personColorVar(who: Role | 'ours'): string {
  return who === 'A' ? v('person-a') : who === 'B' ? v('person-b') : v('shared');
}

/** Muted indigo-blue accent scale (index 6 ≈ light accent, 3 ≈ dark accent). */
const duo: MantineColorsTuple = [
  '#EEF0FA', '#DCE0F4', '#B8C0E9', '#9AA6EC', '#7484CF', '#5868BB', '#4655A8', '#3B4890', '#313C78', '#262F5F',
];
const terracotta: MantineColorsTuple = [
  '#FBEFEA', '#F5DCD2', '#EDBBA8', '#E58F72', '#D8745A', '#C96246', '#B04F33', '#94412A', '#783522', '#5C2819',
];
/** Mantine 'red' mapped to the danger token: index 6 = light danger, index 3 = dark danger. */
const red: MantineColorsTuple = [
  '#FCEEEE', '#F9DCDA', '#F4B8B4', '#F28B82', '#E5675D', '#CC4136', '#B3261E', '#961F19', '#7A1914', '#5E130F',
];
const teal: MantineColorsTuple = [
  '#E6F4F3', '#C9E8E6', '#97D4D0', '#5CC2BC', '#38A6A0', '#1F8C87', '#14716F', '#105C5A', '#0C4847', '#083433',
];

/**
 * Filled controls in our own colours take their text colour from the scheme: white on the light
 * accent, #1B1A18 on the dark accent (#9AA6EC: 7.49:1, where white is 2.32:1). Mantine's
 * autoContrast decides from the LIGHT shade only, so it can't do this by itself.
 */
const OWN_COLOURS = new Set(['duo', 'red', 'terracotta', 'teal']);
const variantColorResolver: VariantColorsResolver = (input) => {
  const base = defaultVariantColorsResolver(input);
  const parsed = parseThemeColor({ color: input.color || input.theme.primaryColor, theme: input.theme });
  if (!parsed.isThemeColor) return base;
  if (input.variant === 'filled') return OWN_COLOURS.has(parsed.color) ? { ...base, color: 'var(--duo-on-person)' } : base;
  // Quiet red actions (Delete) keep the danger token in both schemes (Mantine's dark "light"
  // colour for red is a near-white tint).
  if (parsed.color === 'red' && (input.variant === 'subtle' || input.variant === 'light' || input.variant === 'outline')) {
    return { ...base, color: 'var(--duo-danger)', ...(input.variant === 'outline' ? { border: '1px solid var(--duo-danger)' } : {}) };
  }
  return base;
};

export const FONT_STACK = 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export const theme: MantineThemeOverride = createTheme({
  primaryColor: 'duo',
  primaryShade: { light: 6, dark: 3 },
  colors: { duo, terracotta, teal, red },
  // Filled controls pick dark or light text by luminance: in dark mode the accent (#9AA6EC) gets
  // #1B1A18-ish text (7.49:1) instead of white (2.32:1).
  autoContrast: true,
  luminanceThreshold: 0.3,
  variantColorResolver,
  fontFamily: FONT_STACK,
  headings: {
    fontFamily: FONT_STACK,
    fontWeight: '600',
    sizes: {
      h1: { fontSize: '28px', lineHeight: '1.3' },
      h2: { fontSize: '20px', lineHeight: '1.4' },
      h3: { fontSize: '16px', lineHeight: '1.5' },
      h4: { fontSize: '13px', lineHeight: '1.5' },
    },
  },
  fontSizes: { xs: '13px', sm: '14px', md: '16px', lg: '18px', xl: '20px' },
  lineHeights: { xs: '1.5', sm: '1.55', md: '1.55', lg: '1.55', xl: '1.5' },
  spacing: { xs: '4px', sm: '8px', md: '16px', lg: '24px', xl: '32px' },
  radius: { xs: '4px', sm: '6px', md: '8px', lg: '12px', xl: '16px' },
  defaultRadius: 'md',
  shadows: {
    xs: 'none', sm: '0 1px 2px rgba(0,0,0,0.04)', md: '0 2px 8px rgba(0,0,0,0.06)',
    lg: '0 4px 16px rgba(0,0,0,0.08)', xl: '0 8px 24px rgba(0,0,0,0.10)',
  },
  breakpoints: { xs: '36em', sm: '48em', md: '62em', lg: '75em', xl: '88em' },
  focusRing: 'auto',
  cursorType: 'pointer',
  respectReducedMotion: true,
  components: {
    Paper: { defaultProps: { withBorder: true, shadow: 'none' } },
    Card: { defaultProps: { withBorder: true, shadow: 'none', padding: 'md' } },
    Button: { defaultProps: { radius: 'md' } },
    Modal: { defaultProps: { radius: 'md', centered: true } },
    // ≥44 px targets: every segmented choice's own label (the tappable part) is 44 px tall. Size 'sm'
    // text keeps four choices on one row down to 320 px.
    SegmentedControl: { defaultProps: { size: 'sm' }, styles: { label: { minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', paddingInline: 8 } } },
    // Text inputs, selects and date/time pickers: 44 px tall, 16 px text (no iOS zoom on focus).
    Input: { vars: () => ({ wrapper: { '--input-height': '44px', '--input-fz': '16px' } }) },
    // One label style for every field (size sm, weight 500), whatever size the input is.
    InputWrapper: { vars: () => ({ label: { '--input-label-size': 'var(--mantine-font-size-sm)' } }), styles: { label: { fontWeight: 500 } } },
    Accordion: { styles: { control: { minHeight: 44 } } },
    // Toasts: the close button is a 44 px target too.
    Notification: { defaultProps: { closeButtonProps: { size: 44, 'aria-label': 'Close' } } },
  },
  other: { desktopBreakpointPx: 900, touchTargetPx: 44 },
});

/** Media query for the desktop (sidebar) layout. */
export const DESKTOP_QUERY = '(min-width: 900px)';

export const cssVariablesResolver: CSSVariablesResolver = () => {
  const toVars = (t: Record<TokenName, string>) => {
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(t)) out[`--duo-${k}`] = val;
    out['--mantine-color-body'] = t.surface;
    out['--mantine-color-text'] = t.text;
    out['--mantine-color-dimmed'] = t['text-muted'];
    out['--mantine-color-default-border'] = t.border;
    out['--mantine-color-placeholder'] = t['text-muted'];
    return out;
  };
  return { variables: { '--duo-radius': '8px', '--duo-touch': '44px' }, light: toVars(tokens.light), dark: toVars(tokens.dark) };
};
