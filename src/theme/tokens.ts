import { Platform } from 'react-native';

export const COLORS = {
  bg: '#000000',
  surface: '#111111',
  surfaceElevated: '#171717',
  border: 'rgba(255,255,255,0.12)',
  accent: '#f48c25',
  gold: '#D4AF37',
  text: '#E2E8F0',
  muted: '#64748B',
  onAccent: '#000000',
  danger: '#EF4444',
} as const;

export const RADIUS = 6;

export const MONO_FONT = Platform.select({
  android: 'monospace',
  ios: 'Menlo',
  default: 'monospace',
});
