import { Platform } from 'react-native';

/**
 * Google Material Design 3 (M3) Dark Tonal Color System & Shape Tokens.
 */
export const M3_COLORS = {
  background: '#111318',
  surface: '#191C22',
  surfaceContainerLow: '#1D2026',
  surfaceContainer: '#21252C',
  surfaceContainerHigh: '#2B2F38',
  surfaceContainerHighest: '#363B45',
  primary: '#A8C7FA',
  onPrimary: '#062E6F',
  primaryContainer: '#0842A0',
  onPrimaryContainer: '#D3E3FD',
  secondary: '#BEC6DC',
  onSecondary: '#283141',
  secondaryContainer: '#334459',
  onSecondaryContainer: '#D7E3F7',
  tertiary: '#FFB77C',
  onTertiary: '#4D2600',
  tertiaryContainer: '#6B3B04',
  onTertiaryContainer: '#FFDCC2',
  error: '#F2B8B5',
  onError: '#601410',
  errorContainer: '#8C1D18',
  onErrorContainer: '#F9DEDC',
  onSurface: '#E3E2E6',
  onSurfaceVariant: '#C4C6D0',
  outline: '#8E9099',
  outlineVariant: '#444746',
  success: '#A6F7BD',
  successContainer: '#0E5129',
  onSuccessContainer: '#C4FCDD',
} as const;

export const M3_SHAPE = {
  extraSmall: 8,
  small: 12,
  medium: 16,
  large: 24,
  extraLarge: 28,
  full: 999,
} as const;

export const SANS_FONT = Platform.select({
  android: 'sans-serif',
  ios: 'System',
  default: 'System',
});

export const MONO_FONT = Platform.select({
  android: 'monospace',
  ios: 'Menlo',
  default: 'monospace',
});
