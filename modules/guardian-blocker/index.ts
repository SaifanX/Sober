import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type FrictionMode = 'friction' | 'hard_lock';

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
    blockUnmappedBrowsers: boolean,
    strictMode: boolean,
    frictionMode: FrictionMode,
    unlockSentence: string,
    focusEndEpochMs: number
  ): void;
  getInstalledApps(): Promise<InstalledAppInfo[]>;
  getPermissionStatuses(): PermissionStatuses;
  openPermissionSettings(type: PermissionGateType): boolean;
  getInterceptCountToday(): number;
  getInterceptEventsToday(): InterceptEvent[];
}

const nativeModule =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<GuardianBlockerNativeModule>('GuardianBlocker')
    : null;

export const isNativeBlockerAvailable = nativeModule !== null;

export function syncConfig(
  blockedPackages: string[],
  blockedUrls: string[],
  blockUnmappedBrowsers: boolean,
  strictMode: boolean,
  frictionMode: FrictionMode,
  unlockSentence: string,
  focusEndEpochMs: number
): void {
  nativeModule?.syncConfig(
    blockedPackages,
    blockedUrls,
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
