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
  | 'samsungBattery';

export interface InstalledAppInfo {
  label: string;
  packageName: string;
}

export interface PermissionStatuses {
  accessibility: boolean;
  overlay: boolean;
  usageStats: boolean;
  batteryUnrestricted: boolean;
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
    blockUnmappedBrowsers: boolean,
    strictMode: boolean,
    frictionMode: FrictionMode,
    unlockSentence: string,
    focusEndEpochMs: number
  ): void;
  getInstalledApps(): Promise<InstalledAppInfo[]>;
  getAppUsageMinutesToday(): Promise<Record<string, number>>;
  getPermissionStatuses(): PermissionStatuses;
  openPermissionSettings(type: PermissionGateType): boolean;
  getInterceptCountToday(): number;
  getInterceptEventsToday(): InterceptEvent[];
  getBorrowedMinutesToday(): number;
  clearBorrowedMinutesToday(): void;
  getFocusEndEpochMs(): number;
  getLastServiceHeartbeatMs(): number;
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
  blockUnmappedBrowsers: boolean,
  strictMode: boolean,
  frictionMode: FrictionMode,
  unlockSentence: string,
  focusEndEpochMs: number
): void {
  nativeModule?.syncConfig(
    blockedPackages,
    blockedUrls,
    blockedShortPlatforms,
    dailyLimitsJson,
    schedulesJson,
    blockUnmappedBrowsers,
    strictMode,
    frictionMode,
    unlockSentence,
    focusEndEpochMs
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
      overlay: false,
      usageStats: false,
      batteryUnrestricted: false,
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

export function getBorrowedMinutesToday(): number {
  if (!nativeModule) return 0;
  return nativeModule.getBorrowedMinutesToday();
}

export function clearBorrowedMinutesToday(): void {
  nativeModule?.clearBorrowedMinutesToday();
}

export function getFocusEndEpochMs(): number {
  if (!nativeModule) return 0;
  return nativeModule.getFocusEndEpochMs();
}

export function getLastServiceHeartbeatMs(): number {
  if (!nativeModule) return 0;
  return nativeModule.getLastServiceHeartbeatMs();
}
