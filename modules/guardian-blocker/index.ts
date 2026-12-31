import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type FrictionMode = 'hold_10s' | 'friction' | 'hard_lock';

export type ShortPlatformKey =
  | 'ig_reels'
  | 'ig_explore'
  | 'yt_shorts'
  | 'snap_spotlight'
  | 'reddit_shorts';

export interface FocusScheduleRule {
  id: string;
  label: string;
  startMinutes: number;
  endMinutes: number;
  daysMask: number;
  enabled: boolean;
}

export type PermissionGateType =
  | 'accessibility'
  | 'overlay'
  | 'usageStats'
  | 'battery'
  | 'appInfo'
  | 'deviceAdmin'
  | 'samsungBattery'
  | 'notifications';

export interface InstalledAppInfo {
  label: string;
  packageName: string;
}

export interface PermissionStatuses {
  accessibility: boolean;
  accessibilityConfigured: boolean;
  accessibilityAlive: boolean;
  overlay: boolean;
  usageStats: boolean;
  batteryUnrestricted: boolean;
  deviceAdmin: boolean;
  notifications: boolean;
}

export interface InterceptEvent {
  ts: number;
  target: string;
}

interface GuardianBlockerNativeModule {
  syncConfig(
    blockedPackages: string[],
    blockedUrls: string[],
    blockedShortPlatforms: string[],
    dailyLimitsJson: string,
    schedulesJson: string,
    sentencePoolJson: string,
    blockUnmappedBrowsers: boolean,
    strictMode: boolean,
    frictionMode: FrictionMode,
    unlockSentence: string,
    focusEndEpochMs: number,
    dailyUnlockCap: number
  ): void;
  getInstalledApps(): Promise<InstalledAppInfo[]>;
  getAppUsageMinutesToday(): Promise<Record<string, number>>;
  getPermissionStatuses(): PermissionStatuses;
  openPermissionSettings(type: PermissionGateType): boolean;
  getInterceptCountToday(): number;
  getInterceptEventsToday(): InterceptEvent[];
  getBorrowedMinutes(): number;
  consumeBorrowedMinutes(): number;
  getUnlocksToday(): number;
  getFocusEndEpochMs(): number;
  getLastServiceHeartbeatMs(): number;
  previewOverlay(modeOverride: FrictionMode | null): boolean;
}

const nativeModule =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<GuardianBlockerNativeModule>('GuardianBlocker')
    : null;

export const isNativeBlockerAvailable = nativeModule !== null;

export function syncConfig(
  blockedPackages: string[],
  blockedUrls: string[],
  blockedShortPlatforms: ShortPlatformKey[],
  dailyLimitsJson: string,
  schedulesJson: string,
  sentencePoolJson: string,
  blockUnmappedBrowsers: boolean,
  strictMode: boolean,
  frictionMode: FrictionMode,
  unlockSentence: string,
  focusEndEpochMs: number,
  dailyUnlockCap: number
): void {
  nativeModule?.syncConfig(
    blockedPackages,
    blockedUrls,
    blockedShortPlatforms,
    dailyLimitsJson,
    schedulesJson,
    sentencePoolJson,
    blockUnmappedBrowsers,
    strictMode,
    frictionMode,
    unlockSentence,
    focusEndEpochMs,
    dailyUnlockCap
  );
}

export async function getInstalledApps(): Promise<InstalledAppInfo[]> {
  if (!nativeModule) return [];
  return nativeModule.getInstalledApps();
}

export async function getAppUsageMinutesToday(): Promise<Record<string, number>> {
  if (!nativeModule) return {};
  return nativeModule.getAppUsageMinutesToday();
}

export function getPermissionStatuses(): PermissionStatuses {
  if (!nativeModule) {
    return {
      accessibility: false,
      accessibilityConfigured: false,
      accessibilityAlive: false,
      overlay: false,
      usageStats: false,
      batteryUnrestricted: false,
      deviceAdmin: false,
      notifications: false,
    };
  }
  return nativeModule.getPermissionStatuses();
}

export function openPermissionSettings(type: PermissionGateType): boolean {
  if (!nativeModule) return false;
  return nativeModule.openPermissionSettings(type);
}

export function getInterceptCountToday(): number {
  if (!nativeModule) return 0;
  return nativeModule.getInterceptCountToday();
}

export function getInterceptEventsToday(): InterceptEvent[] {
  if (!nativeModule) return [];
  return nativeModule.getInterceptEventsToday();
}

export function getBorrowedMinutes(): number {
  if (!nativeModule) return 0;
  return nativeModule.getBorrowedMinutes();
}

export function consumeBorrowedMinutes(): number {
  if (!nativeModule) return 0;
  return nativeModule.consumeBorrowedMinutes();
}

export function getUnlocksToday(): number {
  if (!nativeModule) return 0;
  return nativeModule.getUnlocksToday();
}

export function getFocusEndEpochMs(): number {
  if (!nativeModule) return 0;
  return nativeModule.getFocusEndEpochMs();
}

export function getLastServiceHeartbeatMs(): number {
  if (!nativeModule) return 0;
  return nativeModule.getLastServiceHeartbeatMs();
}

export function previewOverlay(modeOverride?: FrictionMode): boolean {
  if (!nativeModule) return false;
  return nativeModule.previewOverlay(modeOverride ?? null);
}
