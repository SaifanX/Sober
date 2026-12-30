import React, { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import {
  getPermissionStatuses,
  isNativeBlockerAvailable,
  openPermissionSettings,
  PermissionStatuses,
} from '../../modules/guardian-blocker';
import { TactileButton } from '../components/TactileButton';
import { COLORS, MONO_FONT, RADIUS } from '../theme/tokens';

interface OnboardingScreenProps {
  onAllGatesVerified: () => void;
}

export function OnboardingScreen({ onAllGatesVerified }: OnboardingScreenProps) {
  const [statuses, setStatuses] = useState<PermissionStatuses>(() =>
    getPermissionStatuses()
  );

  const refreshStatuses = useCallback(() => {
    const next = getPermissionStatuses();
    setStatuses(next);
    if (
      next.accessibility &&
      next.overlay &&
      next.usageStats &&
      next.batteryUnrestricted
    ) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onAllGatesVerified();
    }
  }, [onAllGatesVerified]);

  useEffect(() => {
    refreshStatuses();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refreshStatuses();
      }
    });
    return () => sub.remove();
  }, [refreshStatuses]);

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
        <View style={styles.header}>
          <Text style={styles.brand}>SOBER // SETUP GATES</Text>
          <Text style={styles.progress}>
            {completedCount} / 4 VERIFIED
          </Text>
        </View>

        <Text style={styles.title}>Mandatory System Permissions</Text>
        <Text style={styles.lead}>
          All four Android system gates are required before Sober can enforce
          0ms native blocking overlays offline.
        </Text>

        {!isNativeBlockerAvailable ? (
          <View style={styles.warningCard}>
            <Text style={styles.warningTitle}>NATIVE DEV BUILD REQUIRED</Text>
            <Text style={styles.warningBody}>
              GuardianBlocker native module is not linked in this runtime. Build
              with expo-dev-client / Android prebuild to verify hardware gates.
            </Text>
          </View>
        ) : null}

        {/* Gate 1: Accessibility */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.gateTitle}>1. Accessibility Service</Text>
            <GateBadge ok={statuses.accessibility} />
          </View>
          <Text style={styles.gateDesc}>
            Detects blocked foreground apps and browser address bars locally
            with zero cloud telemetry.
          </Text>
          <View style={styles.guideBox}>
            <Text style={styles.guideHeading}>
              ANDROID 13–16 RESTRICTED SETTINGS SEQUENCE
            </Text>
            <Text style={styles.guideStep}>
              1. Tap OPEN ACCESSIBILITY below and tap the disabled Sober toggle.
            </Text>
            <Text style={styles.guideStep}>
              2. Dismiss the "Restricted setting" dialog (this unlocks the menu).
            </Text>
            <Text style={styles.guideStep}>
              3. Tap OPEN APP INFO below, tap the top-right ⋮ menu, choose
              "Allow restricted settings", then return and enable Sober.
            </Text>
          </View>
          <View style={styles.btnRow}>
            <TactileButton
              label={statuses.accessibility ? 'VERIFIED' : 'OPEN ACCESSIBILITY'}
              variant={statuses.accessibility ? 'gold' : 'primary'}
              onPress={() => openPermissionSettings('accessibility')}
              style={styles.flexBtn}
            />
            <TactileButton
              label="OPEN APP INFO"
              variant="secondary"
              onPress={() => openPermissionSettings('appInfo')}
              style={styles.flexBtn}
            />
          </View>
        </View>

        {/* Gate 2: Display Over Apps */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.gateTitle}>2. Display Over Other Apps</Text>
            <GateBadge ok={statuses.overlay} />
          </View>
          <Text style={styles.gateDesc}>
            Renders the pitch-black native WindowManager lock overlay directly
            over distracted apps without clearing their back-stack.
          </Text>
          <TactileButton
            label={statuses.overlay ? 'VERIFIED' : 'GRANT OVERLAY ACCESS'}
            variant={statuses.overlay ? 'gold' : 'primary'}
            onPress={() => openPermissionSettings('overlay')}
          />
        </View>

        {/* Gate 3: Usage Access */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.gateTitle}>3. Usage Access</Text>
            <GateBadge ok={statuses.usageStats} />
          </View>
          <Text style={styles.gateDesc}>
            Allows reliable foreground package inspection across OEM launchers
            and multi-window transitions.
          </Text>
          <TactileButton
            label={statuses.usageStats ? 'VERIFIED' : 'OPEN USAGE ACCESS'}
            variant={statuses.usageStats ? 'gold' : 'primary'}
            onPress={() => openPermissionSettings('usageStats')}
          />
        </View>

        {/* Gate 4: Unrestricted Battery */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.gateTitle}>4. Unrestricted Battery</Text>
            <GateBadge ok={statuses.batteryUnrestricted} />
          </View>
          <Text style={styles.gateDesc}>
            Prevents Android Doze from killing the blocker service mid-session.
          </Text>
          <View style={styles.guideBox}>
            <Text style={styles.guideHeading}>SAMSUNG ONE UI ADDITIONAL STEP</Text>
            <Text style={styles.guideStep}>
              Set Apps {'>'} Sober {'>'} Battery {'>'} Unrestricted, AND in
              Device Care {'>'} Battery {'>'} Background usage limits add Sober
              to "Never sleeping apps".
            </Text>
          </View>
          <View style={styles.btnRow}>
            <TactileButton
              label={
                statuses.batteryUnrestricted
                  ? 'VERIFIED'
                  : 'DISABLE OPTIMIZATION'
              }
              variant={statuses.batteryUnrestricted ? 'gold' : 'primary'}
              onPress={() => openPermissionSettings('battery')}
              style={styles.flexBtn}
            />
            <TactileButton
              label="SAMSUNG BATTERY"
              variant="secondary"
              onPress={() => openPermissionSettings('samsungBattery')}
              style={styles.flexBtn}
            />
          </View>
        </View>

        <TactileButton
          label="RE-VERIFY ALL GATES"
          variant="secondary"
          onPress={refreshStatuses}
          haptic="medium"
          style={styles.verifyBtn}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

function GateBadge({ ok }: { ok: boolean }) {
  return (
    <View style={[styles.badge, ok ? styles.badgeOk : styles.badgePending]}>
      <Text style={[styles.badgeText, ok ? styles.badgeTextOk : styles.badgeTextPending]}>
        {ok ? 'PASS' : 'LOCKED'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brand: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1,
  },
  progress: {
    color: COLORS.gold,
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  title: {
    color: COLORS.text,
    fontSize: 22,
    fontWeight: '700',
  },
  lead: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 19,
  },
  warningCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.accent,
    borderRadius: RADIUS,
    padding: 14,
  },
  warningTitle: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  warningBody: {
    color: COLORS.text,
    fontSize: 13,
    lineHeight: 18,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    padding: 16,
    gap: 10,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  gateTitle: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS,
    borderWidth: 1,
  },
  badgeOk: {
    backgroundColor: COLORS.gold,
    borderColor: COLORS.gold,
  },
  badgePending: {
    backgroundColor: COLORS.bg,
    borderColor: COLORS.border,
  },
  badgeText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  badgeTextOk: {
    color: COLORS.onAccent,
  },
  badgeTextPending: {
    color: COLORS.muted,
  },
  gateDesc: {
    color: COLORS.text,
    fontSize: 13,
    lineHeight: 18,
  },
  guideBox: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    padding: 12,
    gap: 4,
  },
  guideHeading: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  guideStep: {
    color: COLORS.text,
    fontSize: 12,
    lineHeight: 17,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  flexBtn: {
    flex: 1,
  },
  verifyBtn: {
    marginTop: 6,
  },
});
