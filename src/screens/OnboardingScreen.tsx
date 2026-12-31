import React, { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  getPermissionStatuses,
  isNativeBlockerAvailable,
  openPermissionSettings,
  PermissionStatuses,
} from '../../modules/guardian-blocker';
import { TactileButton } from '../components/TactileButton';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

interface OnboardingScreenProps {
  onDone: () => void;
}

export function OnboardingScreen({ onDone }: OnboardingScreenProps) {
  const [statuses, setStatuses] = useState<PermissionStatuses>(() =>
    getPermissionStatuses()
  );

  const refreshStatuses = useCallback(() => {
    setStatuses(getPermissionStatuses());
  }, []);

  useEffect(() => {
    refreshStatuses();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refreshStatuses();
      }
    });
    return () => sub.remove();
  }, [refreshStatuses]);

  const coreReady = statuses.accessibility && statuses.overlay;
  const serviceKilledByOs =
    statuses.accessibilityConfigured && !statuses.accessibilityAlive;
  const completedCount = [
    statuses.accessibility,
    statuses.overlay,
    statuses.usageStats,
    statuses.batteryUnrestricted,
  ].filter(Boolean).length;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.topRow}>
          <View style={styles.iconCircle}>
            <MaterialIcons
              name="verified-user"
              size={24}
              color={M3_COLORS.onPrimaryContainer}
            />
          </View>
          <View style={styles.topTextWrap}>
            <Text style={styles.title}>Shield Permissions</Text>
            <Text style={styles.subtitle}>
              {completedCount} of 4 enabled · Core shield requires 2
            </Text>
          </View>
        </View>

        {!isNativeBlockerAvailable ? (
          <View style={styles.infoBanner}>
            <MaterialIcons
              name="info-outline"
              size={20}
              color={M3_COLORS.onTertiaryContainer}
            />
            <Text style={styles.infoBannerText}>
              Native blocker module requires the Android APK build (not Expo Go).
              You can still explore the app and configure rules now.
            </Text>
          </View>
        ) : null}

        {serviceKilledByOs ? (
          <View style={styles.infoBanner}>
            <MaterialIcons
              name="warning-amber"
              size={20}
              color={M3_COLORS.onTertiaryContainer}
            />
            <Text style={styles.infoBannerText}>
              Accessibility is toggled on in Settings, but Android killed the
              background service. Toggle Sober off and back on inside
              Accessibility Settings to restart it.
            </Text>
          </View>
        ) : null}

        <Text style={styles.groupHeading}>Required for app blocking</Text>

        {/* 1. Accessibility Service */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Accessibility Service</Text>
            <StatusChip
              granted={statuses.accessibility}
              labelOverride={serviceKilledByOs ? 'Killed by OS' : undefined}
            />
          </View>
          <Text style={styles.cardBody}>
            Detects when a blocked app, Reel/Short, or URL opens so Sober can
            show the lock overlay immediately.
          </Text>

          <View style={styles.helperCard}>
            <Text style={styles.helperTitle}>
              Android 13+ Restricted Settings Tip
            </Text>
            <Text style={styles.helperText}>
              If Sober is greyed out: tap it once, dismiss the Restricted setting
              dialog, tap App Info below, open the top-right ⋮ menu, choose
              "Allow restricted settings", then come back and enable Sober.
            </Text>
          </View>

          <View style={styles.btnRow}>
            <TactileButton
              label={
                statuses.accessibility
                  ? 'Active'
                  : serviceKilledByOs
                    ? 'Restart Service'
                    : 'Open Accessibility'
              }
              variant={statuses.accessibility ? 'tonal' : 'filled'}
              icon={statuses.accessibility ? 'check' : 'accessibility-new'}
              onPress={() => openPermissionSettings('accessibility')}
              style={styles.flexBtn}
            />
            <TactileButton
              label="App Info"
              variant="outlined"
              icon="settings"
              onPress={() => openPermissionSettings('appInfo')}
              style={styles.flexBtn}
            />
          </View>
        </View>

        {/* 2. Display Over Apps */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Display Over Other Apps</Text>
            <StatusChip granted={statuses.overlay} />
          </View>
          <Text style={styles.cardBody}>
            Lets Sober draw the lock screen cleanly on top of blocked apps
            without losing your session.
          </Text>
          <TactileButton
            label={statuses.overlay ? 'Granted' : 'Allow Overlay'}
            variant={statuses.overlay ? 'tonal' : 'filled'}
            icon={statuses.overlay ? 'check' : 'layers'}
            onPress={() => openPermissionSettings('overlay')}
          />
        </View>

        <Text style={styles.groupHeading}>Recommended for reliability</Text>

        {/* 3. Unrestricted Battery + Samsung unused-permissions tip */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Unrestricted Battery</Text>
            <StatusChip granted={statuses.batteryUnrestricted} optional />
          </View>
          <Text style={styles.cardBody}>
            Keeps Android from putting Sober to sleep. On Samsung One UI, also
            open App Info and turn OFF "Remove permissions if app is unused" /
            "Pause app activity if unused", and add Sober to "Never sleeping
            apps".
          </Text>
          <View style={styles.btnRow}>
            <TactileButton
              label={
                statuses.batteryUnrestricted
                  ? 'Unrestricted'
                  : 'Allow Battery'
              }
              variant={statuses.batteryUnrestricted ? 'tonal' : 'outlined'}
              icon="battery-charging-full"
              onPress={() => openPermissionSettings('battery')}
              style={styles.flexBtn}
            />
            <TactileButton
              label="Samsung Care"
              variant="outlined"
              onPress={() => openPermissionSettings('samsungBattery')}
              style={styles.flexBtn}
            />
          </View>
        </View>

        {/* 4. Usage Access */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Usage Access</Text>
            <StatusChip granted={statuses.usageStats} optional />
          </View>
          <Text style={styles.cardBody}>
            Enables daily per-app time limits (e.g. 15m/day) and screen-time
            readouts in Blocklist.
          </Text>
          <TactileButton
            label={statuses.usageStats ? 'Granted' : 'Open Usage Access'}
            variant={statuses.usageStats ? 'tonal' : 'outlined'}
            icon="query-stats"
            onPress={() => openPermissionSettings('usageStats')}
          />
        </View>

        {/* 5. Optional Uninstall Lock (Device Admin) */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>OS Uninstall Lock</Text>
            <StatusChip granted={statuses.deviceAdmin} optional />
          </View>
          <Text style={styles.cardBody}>
            Optional Android Device Admin protection so Sober cannot be
            uninstalled quickly from your launcher while Strict Mode is active.
          </Text>
          <TactileButton
            label={
              statuses.deviceAdmin ? 'Device Admin Active' : 'Enable Uninstall Lock'
            }
            variant={statuses.deviceAdmin ? 'tonal' : 'outlined'}
            icon="admin-panel-settings"
            onPress={() => openPermissionSettings('deviceAdmin')}
          />
        </View>

        <View style={styles.bottomActions}>
          <TactileButton
            label="Refresh Status"
            variant="tonal"
            icon="refresh"
            onPress={() => {
              refreshStatuses();
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            }}
          />
          <TactileButton
            label={coreReady ? 'Continue to Sober' : 'Skip for Now'}
            variant={coreReady ? 'filled' : 'text'}
            icon={coreReady ? 'arrow-forward' : undefined}
            onPress={() => {
              if (coreReady) {
                void Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Success
                );
              }
              onDone();
            }}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function StatusChip({
  granted,
  optional = false,
  labelOverride,
}: {
  granted: boolean;
  optional?: boolean;
  labelOverride?: string;
}) {
  return (
    <View
      style={[
        styles.chip,
        granted
          ? styles.chipGranted
          : optional
            ? styles.chipOptional
            : styles.chipMissing,
      ]}
    >
      <Text
        style={[
          styles.chipText,
          {
            color: granted
              ? M3_COLORS.onSuccessContainer
              : optional
                ? M3_COLORS.onSurfaceVariant
                : M3_COLORS.onTertiaryContainer,
          },
        ]}
      >
        {labelOverride ?? (granted ? 'Active' : optional ? 'Optional' : 'Required')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: M3_COLORS.background,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 20,
    paddingBottom: 40,
    gap: 14,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 4,
  },
  iconCircle: {
    width: 48,
    height: 48,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTextWrap: {
    flex: 1,
  },
  title: {
    color: M3_COLORS.onSurface,
    fontSize: 24,
    fontWeight: '700',
  },
  subtitle: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    marginTop: 2,
  },
  infoBanner: {
    backgroundColor: M3_COLORS.tertiaryContainer,
    borderRadius: M3_SHAPE.medium,
    padding: 14,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
  },
  infoBannerText: {
    flex: 1,
    color: M3_COLORS.onTertiaryContainer,
    fontSize: 13,
    lineHeight: 18,
  },
  groupHeading: {
    color: M3_COLORS.primary,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 6,
    marginLeft: 4,
  },
  card: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 18,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 17,
    fontWeight: '600',
    flex: 1,
    minWidth: 0,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: M3_SHAPE.full,
  },
  chipGranted: {
    backgroundColor: M3_COLORS.successContainer,
  },
  chipOptional: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
  },
  chipMissing: {
    backgroundColor: M3_COLORS.tertiaryContainer,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  cardBody: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 19,
  },
  helperCard: {
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    padding: 12,
    gap: 4,
  },
  helperTitle: {
    color: M3_COLORS.primary,
    fontSize: 12,
    fontWeight: '600',
  },
  helperText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 17,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flexBtn: {
    flex: 1,
  },
  bottomActions: {
    gap: 10,
    marginTop: 8,
  },
});
