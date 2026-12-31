import React, { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  PermissionsAndroid,
  Platform,
  Pressable,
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
  const [showRestrictedHelp, setShowRestrictedHelp] = useState(false);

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

  const coreDone =
    (statuses.accessibility ? 1 : 0) + (statuses.overlay ? 1 : 0);
  const coreReady = coreDone === 2;
  const serviceKilledByOs =
    statuses.accessibilityConfigured && !statuses.accessibilityAlive;

  const handleRequestNotifications = async () => {
    if (Platform.OS === 'android' && Platform.Version >= 33) {
      try {
        const res = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
        );
        if (res === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
          openPermissionSettings('notifications');
        }
      } catch {
        openPermissionSettings('notifications');
      }
    } else {
      openPermissionSettings('notifications');
    }
    refreshStatuses();
  };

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
              size={22}
              color={M3_COLORS.onPrimaryContainer}
            />
          </View>
          <View style={styles.topTextWrap}>
            <Text style={styles.title}>Shield Setup</Text>
            <Text style={styles.subtitle}>
              {coreDone}/2 core permissions active
            </Text>
          </View>
          <Pressable onPress={refreshStatuses} style={styles.refreshBtn}>
            <MaterialIcons
              name="refresh"
              size={20}
              color={M3_COLORS.onSurfaceVariant}
            />
          </Pressable>
        </View>

        {!isNativeBlockerAvailable ? (
          <View style={styles.infoBanner}>
            <MaterialIcons
              name="info-outline"
              size={18}
              color={M3_COLORS.onTertiaryContainer}
            />
            <Text style={styles.infoBannerText}>
              Native blocking requires the Android APK build (not Expo Go).
            </Text>
          </View>
        ) : null}

        {serviceKilledByOs ? (
          <View style={styles.infoBanner}>
            <MaterialIcons
              name="warning-amber"
              size={18}
              color={M3_COLORS.onTertiaryContainer}
            />
            <Text style={styles.infoBannerText}>
              Android stopped Sober&apos;s background service. Toggle Sober off
              and back on inside Accessibility Settings to restart it.
            </Text>
          </View>
        ) : null}

        <Text style={styles.groupHeading}>STEP 1 · CORE SHIELD</Text>

        {/* 01 Accessibility */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.stepNum}>01</Text>
            <Text style={styles.cardTitle}>Accessibility Service</Text>
            <StatusChip
              granted={statuses.accessibility}
              labelOverride={serviceKilledByOs ? 'Restart' : undefined}
            />
          </View>
          <Text style={styles.cardBody}>
            Watches foreground apps & Reels/Shorts so Sober locks distractions in
            0ms.
          </Text>

          <Pressable
            onPress={() => setShowRestrictedHelp((v) => !v)}
            style={styles.helpToggle}
          >
            <Text style={styles.helpToggleText}>
              {showRestrictedHelp
                ? 'Hide Android 13+ steps'
                : 'Greyed out? How to unlock Restricted Settings'}
            </Text>
            <MaterialIcons
              name={showRestrictedHelp ? 'expand-less' : 'expand-more'}
              size={18}
              color={M3_COLORS.primary}
            />
          </Pressable>

          {showRestrictedHelp ? (
            <View style={styles.helperCard}>
              <Text style={styles.helperText}>
                1. Tap Sober in Accessibility and dismiss the Restricted popup.
                {'\n'}2. Tap App Info below → top-right ⋮ menu → Allow
                restricted settings.{'\n'}3. Return to Accessibility and switch
                Sober on.
              </Text>
            </View>
          ) : null}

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

        {/* 02 Display Over Apps */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.stepNum}>02</Text>
            <Text style={styles.cardTitle}>Display Over Apps</Text>
            <StatusChip granted={statuses.overlay} />
          </View>
          <Text style={styles.cardBody}>
            Draws Sober&apos;s lock card and Reels/Shorts tab shield directly on
            screen.
          </Text>
          <TactileButton
            label={statuses.overlay ? 'Granted' : 'Allow Overlay'}
            variant={statuses.overlay ? 'tonal' : 'filled'}
            icon={statuses.overlay ? 'check' : 'layers'}
            onPress={() => openPermissionSettings('overlay')}
          />
        </View>

        <Text style={styles.groupHeading}>STEP 2 · RELIABILITY & EXTRAS</Text>

        {/* Compact Optional Checklist Card */}
        <View style={styles.optionalCard}>
          <OptionalRow
            title="Unrestricted Battery"
            sub="Prevents OS sleep (Samsung: also disable unused-app pause)"
            granted={statuses.batteryUnrestricted}
            actionLabel="Allow"
            onPress={() => openPermissionSettings('battery')}
            secondaryActionLabel="Samsung"
            onSecondaryPress={() => openPermissionSettings('samsungBattery')}
          />
          <OptionalRow
            title="Usage Access"
            sub="Powers per-app daily time budgets (e.g. 15m/day)"
            granted={statuses.usageStats}
            actionLabel="Allow"
            onPress={() => openPermissionSettings('usageStats')}
          />
          <OptionalRow
            title="Live Focus Notification"
            sub="Quiet countdown indicator while a session is running"
            granted={statuses.notifications}
            actionLabel="Allow"
            onPress={() => void handleRequestNotifications()}
          />
          <OptionalRow
            title="OS Uninstall Lock"
            sub="Device Admin guard against impulse uninstalls"
            granted={statuses.deviceAdmin}
            actionLabel="Enable"
            onPress={() => openPermissionSettings('deviceAdmin')}
            isLast
          />
        </View>
      </ScrollView>

      {/* Sticky Footer Action */}
      <View style={styles.footer}>
        <TactileButton
          label={coreReady ? 'Enter Sober' : 'Skip Setup for Now'}
          variant={coreReady ? 'filled' : 'tonal'}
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
    </SafeAreaView>
  );
}

function OptionalRow({
  title,
  sub,
  granted,
  actionLabel,
  onPress,
  secondaryActionLabel,
  onSecondaryPress,
  isLast = false,
}: {
  title: string;
  sub: string;
  granted: boolean;
  actionLabel: string;
  onPress: () => void;
  secondaryActionLabel?: string;
  onSecondaryPress?: () => void;
  isLast?: boolean;
}) {
  return (
    <View style={[styles.optRow, isLast && styles.optRowLast]}>
      <View style={styles.optTextWrap}>
        <Text style={styles.optTitle}>{title}</Text>
        <Text style={styles.optSub}>{sub}</Text>
      </View>

      <View style={styles.optActions}>
        {secondaryActionLabel && onSecondaryPress ? (
          <Pressable onPress={onSecondaryPress} style={styles.miniBtn}>
            <Text style={styles.miniBtnText}>{secondaryActionLabel}</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={onPress}
          style={[styles.miniBtn, granted && styles.miniBtnGranted]}
        >
          <Text
            style={[styles.miniBtnText, granted && styles.miniBtnTextGranted]}
          >
            {granted ? 'Active' : actionLabel}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function StatusChip({
  granted,
  labelOverride,
}: {
  granted: boolean;
  labelOverride?: string;
}) {
  return (
    <View
      style={[
        styles.chip,
        granted ? styles.chipGranted : styles.chipMissing,
      ]}
    >
      <Text
        style={[
          styles.chipText,
          {
            color: granted
              ? M3_COLORS.onSuccessContainer
              : M3_COLORS.onTertiaryContainer,
          },
        ]}
      >
        {labelOverride ?? (granted ? 'Active' : 'Required')}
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
    paddingBottom: 24,
    gap: 14,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconCircle: {
    width: 44,
    height: 44,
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
    fontSize: 22,
    fontWeight: '700',
  },
  subtitle: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
  },
  refreshBtn: {
    width: 40,
    height: 40,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoBanner: {
    backgroundColor: M3_COLORS.tertiaryContainer,
    borderRadius: M3_SHAPE.medium,
    padding: 12,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  infoBannerText: {
    flex: 1,
    color: M3_COLORS.onTertiaryContainer,
    fontSize: 12,
    lineHeight: 17,
  },
  groupHeading: {
    color: M3_COLORS.outline,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginTop: 4,
    marginLeft: 2,
  },
  card: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 18,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepNum: {
    color: M3_COLORS.primary,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cardTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 17,
    fontWeight: '600',
    flex: 1,
    minWidth: 0,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: M3_SHAPE.full,
  },
  chipGranted: {
    backgroundColor: M3_COLORS.successContainer,
  },
  chipMissing: {
    backgroundColor: M3_COLORS.tertiaryContainer,
  },
  chipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  cardBody: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 18,
  },
  helpToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  helpToggleText: {
    color: M3_COLORS.primary,
    fontSize: 12,
    fontWeight: '600',
  },
  helperCard: {
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    padding: 12,
  },
  helperText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 18,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flexBtn: {
    flex: 1,
  },
  optionalCard: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  optRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: M3_COLORS.outlineVariant,
  },
  optRowLast: {
    borderBottomWidth: 0,
  },
  optTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  optTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 14,
    fontWeight: '600',
  },
  optSub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 16,
  },
  optActions: {
    flexDirection: 'row',
    gap: 6,
    flexShrink: 0,
  },
  miniBtn: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniBtnGranted: {
    backgroundColor: M3_COLORS.successContainer,
  },
  miniBtnText: {
    color: M3_COLORS.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  miniBtnTextGranted: {
    color: M3_COLORS.onSuccessContainer,
  },
  footer: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: M3_COLORS.background,
    borderTopWidth: 1,
    borderTopColor: M3_COLORS.surfaceContainer,
  },
});
