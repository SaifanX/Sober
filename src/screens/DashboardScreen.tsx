import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  NavigationProp,
  ParamListBase,
  useFocusEffect,
  useNavigation,
} from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  consumeBorrowedMinutes,
  getBorrowedMinutes,
  getInterceptCountToday,
  getInterceptEventsToday,
  getLastServiceHeartbeatMs,
  getPermissionStatuses,
  PermissionStatuses,
} from '../../modules/guardian-blocker';
import {
  generateDailyPatternMirror,
  getStoredApiKey,
} from '../ai/byokClient';
import { AiSettingsModal } from '../components/AiSettingsModal';
import { TactileButton } from '../components/TactileButton';
import {
  getGuardianSnapshot,
  GuardianStateSnapshot,
  pullQuickTileFocusState,
  setSetting,
  upsertBlockedPackage,
} from '../db/database';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

interface DashboardScreenProps {
  onOpenPermissions: () => void;
}

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '00:00:00';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

const FocusCountdownText = memo(function FocusCountdownText({
  endEpochMs,
  onCompleted,
}: {
  endEpochMs: number;
  onCompleted: () => void;
}) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const remainingMs = Math.max(0, endEpochMs - nowMs);
  const isActive = endEpochMs > 0 && remainingMs > 0;

  useEffect(() => {
    setNowMs(Date.now());
    if (endEpochMs <= Date.now()) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      if (t >= endEpochMs) {
        clearInterval(id);
        onCompleted();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [endEpochMs, onCompleted]);

  return (
    <Text style={styles.heroTimer}>
      {isActive ? formatCountdown(remainingMs) : 'Ready'}
    </Text>
  );
});

export function DashboardScreen({ onOpenPermissions }: DashboardScreenProps) {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const [snapshot, setSnapshot] = useState<GuardianStateSnapshot>(() =>
    getGuardianSnapshot()
  );
  const [permissions, setPermissions] = useState<PermissionStatuses>(() =>
    getPermissionStatuses()
  );
  const [interceptsToday, setInterceptsToday] = useState<number>(() =>
    getInterceptCountToday()
  );
  const [borrowedMinutes, setBorrowedMinutes] = useState<number>(() =>
    getBorrowedMinutes()
  );
  const [serviceLive, setServiceLive] = useState<boolean>(false);
  const [hasAiKey, setHasAiKey] = useState(false);
  const [aiModalVisible, setAiModalVisible] = useState(false);
  const [mirrorLoading, setMirrorLoading] = useState(false);
  const [mirrorError, setMirrorError] = useState<string | null>(null);
  const [focusLabelInput, setFocusLabelInput] = useState(
    snapshot.settings.focusLabel
  );

  const reloadState = useCallback(() => {
    pullQuickTileFocusState();
    const next = getGuardianSnapshot();
    const perms = getPermissionStatuses();
    const hb = getLastServiceHeartbeatMs();
    setSnapshot(next);
    setFocusLabelInput(next.settings.focusLabel);
    setInterceptsToday(getInterceptCountToday());
    setBorrowedMinutes(getBorrowedMinutes());
    setPermissions(perms);
    setServiceLive(perms.accessibility && perms.overlay && hb > 0);
    void getStoredApiKey().then((k) => setHasAiKey(Boolean(k)));
  }, []);

  useFocusEffect(
    useCallback(() => {
      reloadState();
    }, [reloadState])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        reloadState();
      }
    });
    return () => sub.remove();
  }, [reloadState]);

  const isFocusActive = snapshot.settings.focusEndEpochMs > Date.now();
  const strictLockedSession = isFocusActive && snapshot.settings.strictMode;

  const handleSessionCompleted = useCallback(() => {
    pullQuickTileFocusState();
    const latest = getGuardianSnapshot();
    if (latest.settings.focusEndEpochMs <= Date.now()) {
      setSetting('focus_end_epoch_ms', '0');
    }
    reloadState();
  }, [reloadState]);

  const startFocusSession = (minutes: number) => {
    const cleanLabel = focusLabelInput.trim() || 'Deep Focus';
    // Consume Focus Debt immediately so ending early or toggling Quick Tile never double-charges it
    const debt = consumeBorrowedMinutes();
    const totalMinutes = minutes + debt;
    const endMs = Date.now() + totalMinutes * 60 * 1000;
    setSetting('focus_label', cleanLabel);
    setSetting('focus_end_epoch_ms', String(endMs));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    reloadState();
  };

  const endFocusSession = () => {
    if (snapshot.settings.strictMode) return;
    setSetting('focus_end_epoch_ms', '0');
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    reloadState();
  };

  const toggleStrictMode = (nextVal: boolean) => {
    if (strictLockedSession) return;
    setSetting('strict_mode', nextVal ? '1' : '0');
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    reloadState();
  };

  const handleRefreshMirror = async () => {
    setMirrorLoading(true);
    setMirrorError(null);
    try {
      const events = getInterceptEventsToday();
      const count = getInterceptCountToday();
      await generateDailyPatternMirror(events, count);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      reloadState();
    } catch (err) {
      setMirrorError(
        err instanceof Error ? err.message : 'Unable to generate insight.'
      );
    } finally {
      setMirrorLoading(false);
    }
  };

  const corePermissionsMissing =
    !permissions.accessibility || !permissions.overlay;
  const serviceKilledByOs =
    permissions.accessibilityConfigured && !permissions.accessibilityAlive;
  const activePackageCount = snapshot.packages.filter((p) => p.enabled).length;
  const limitedAppCount = Object.keys(snapshot.settings.dailyLimits).length;
  const activeShortsCount = snapshot.settings.blockedShortPlatforms.length;

  const modeLabel =
    snapshot.settings.frictionMode === 'hard_lock'
      ? 'Hard Lock'
      : snapshot.settings.frictionMode === 'friction'
        ? 'Type Phrase'
        : '10s Hold';

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* M3 Top App Bar */}
        <View style={styles.topBar}>
          <View style={styles.brandGroup}>
            <Text style={styles.appTitle}>Sober</Text>
            <Text style={styles.appSubtitle}>
              {activePackageCount} blocked · {limitedAppCount} timed ·{' '}
              {activeShortsCount} feeds
            </Text>
          </View>

          <View style={styles.topActions}>
            <Pressable
              onPress={() => setAiModalVisible(true)}
              style={[
                styles.aiChip,
                hasAiKey ? styles.aiChipActive : styles.aiChipIdle,
              ]}
              accessibilityRole="button"
            >
              <MaterialIcons
                name="auto-awesome"
                size={16}
                color={
                  hasAiKey
                    ? M3_COLORS.onPrimaryContainer
                    : M3_COLORS.onSurfaceVariant
                }
              />
              <Text
                style={[
                  styles.aiChipText,
                  hasAiKey && { color: M3_COLORS.onPrimaryContainer },
                ]}
                numberOfLines={1}
              >
                {hasAiKey ? snapshot.settings.aiModel : 'AI Key'}
              </Text>
            </Pressable>

            <Pressable
              onPress={onOpenPermissions}
              style={styles.iconButton}
              accessibilityRole="button"
            >
              <MaterialIcons
                name={corePermissionsMissing ? 'gpp-maybe' : 'verified-user'}
                size={22}
                color={
                  corePermissionsMissing
                    ? M3_COLORS.tertiary
                    : M3_COLORS.primary
                }
              />
            </Pressable>
          </View>
        </View>

        {/* Permissions / Dead-Service Health Banner */}
        {corePermissionsMissing ? (
          <Pressable
            onPress={onOpenPermissions}
            style={styles.setupBanner}
            accessibilityRole="button"
          >
            <MaterialIcons
              name={serviceKilledByOs ? 'warning-amber' : 'shield'}
              size={22}
              color={M3_COLORS.onTertiaryContainer}
            />
            <View style={styles.setupTextWrap}>
              <Text style={styles.setupTitle}>
                {serviceKilledByOs
                  ? 'Blocker service stopped by Android'
                  : 'Finish shield permissions'}
              </Text>
              <Text style={styles.setupBody}>
                {serviceKilledByOs
                  ? 'Tap to re-enable Accessibility and restore 0ms blocking.'
                  : 'Enable Accessibility & Overlay so Sober can intercept blocked apps.'}
              </Text>
            </View>
            <MaterialIcons
              name="chevron-right"
              size={22}
              color={M3_COLORS.onTertiaryContainer}
            />
          </Pressable>
        ) : null}

        {/* Borrowed Time Debt Banner */}
        {borrowedMinutes > 0 ? (
          <View style={styles.setupBanner}>
            <MaterialIcons
              name="schedule"
              size={20}
              color={M3_COLORS.onTertiaryContainer}
            />
            <View style={styles.setupTextWrap}>
              <Text style={styles.setupTitle}>
                {borrowedMinutes}m Focus Debt
              </Text>
              <Text style={styles.setupBody}>
                Added automatically onto your next Focus Session. Temporary
                passes lock again when your screen turns off.
              </Text>
            </View>
          </View>
        ) : null}

        {/* Hero Focus Card */}
        <View style={[styles.heroCard, isFocusActive && styles.heroCardActive]}>
          <View style={styles.heroHeader}>
            <View
              style={[
                styles.statusPill,
                isFocusActive
                  ? styles.statusPillActive
                  : serviceLive
                    ? styles.statusPillLive
                    : styles.statusPillReady,
              ]}
            >
              <MaterialIcons
                name={isFocusActive ? 'bolt' : 'shield'}
                size={15}
                color={
                  isFocusActive
                    ? M3_COLORS.onPrimaryContainer
                    : serviceLive
                      ? M3_COLORS.onSuccessContainer
                      : M3_COLORS.onSecondaryContainer
                }
              />
              <Text
                style={[
                  styles.statusPillText,
                  isFocusActive && { color: M3_COLORS.onPrimaryContainer },
                  !isFocusActive &&
                    serviceLive && { color: M3_COLORS.onSuccessContainer },
                ]}
              >
                {isFocusActive
                  ? 'Focus Session Active'
                  : serviceLive
                    ? 'Shield Live'
                    : 'Shield Ready'}
              </Text>
            </View>

            <Text style={styles.modeLabel}>{modeLabel}</Text>
          </View>

          <FocusCountdownText
            endEpochMs={snapshot.settings.focusEndEpochMs}
            onCompleted={handleSessionCompleted}
          />
          <Text style={styles.heroSubtext}>
            {isFocusActive
              ? `${snapshot.settings.focusLabel} · Play Store & unmapped browsers locked`
              : borrowedMinutes > 0
                ? `Next session includes +${borrowedMinutes}m borrowed time payback.`
                : 'Blocked apps & Reels/Shorts are intercepted automatically.'}
          </Text>

          <TextInput
            value={focusLabelInput}
            onChangeText={setFocusLabelInput}
            onEndEditing={() =>
              setSetting('focus_label', focusLabelInput.trim() || 'Deep Focus')
            }
            placeholder="What are you focusing on?"
            placeholderTextColor={M3_COLORS.outline}
            style={styles.sessionInput}
          />

          <View style={styles.presetRow}>
            {[15, 25, 45, 60].map((mins) => (
              <TactileButton
                key={mins}
                label={
                  borrowedMinutes > 0
                    ? `${mins + borrowedMinutes}m`
                    : mins === 60
                      ? '1 hr'
                      : `${mins}m`
                }
                variant="filled"
                onPress={() => startFocusSession(mins)}
                haptic="none"
                style={styles.presetBtn}
              />
            ))}
          </View>

          {isFocusActive ? (
            <TactileButton
              label={
                strictLockedSession ? 'Strict Mode Locked' : 'End Session'
              }
              variant="outlined"
              icon={strictLockedSession ? 'lock' : 'stop'}
              disabled={strictLockedSession}
              onPress={endFocusSession}
              haptic="none"
            />
          ) : null}
        </View>

        {/* Quick-Block App Chips right on Home */}
        <View style={styles.card}>
          <View style={styles.rowHeader}>
            <Text style={styles.cardTitle}>Quick Block</Text>
            <Pressable onPress={() => navigation.navigate('Rules')}>
              <Text style={styles.linkText}>All apps</Text>
            </Pressable>
          </View>
          <View style={styles.chipWrap}>
            {snapshot.packages.slice(0, 8).map((pkg) => (
              <Pressable
                key={pkg.packageName}
                onPress={() => {
                  upsertBlockedPackage(
                    pkg.packageName,
                    pkg.label,
                    !pkg.enabled
                  );
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  reloadState();
                }}
                style={[
                  styles.appChip,
                  pkg.enabled && styles.appChipBlocked,
                ]}
              >
                <MaterialIcons
                  name={pkg.enabled ? 'block' : 'check-circle-outline'}
                  size={15}
                  color={
                    pkg.enabled
                      ? M3_COLORS.onPrimaryContainer
                      : M3_COLORS.onSurfaceVariant
                  }
                />
                <Text
                  style={[
                    styles.appChipText,
                    pkg.enabled && styles.appChipTextBlocked,
                  ]}
                >
                  {pkg.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Smart Strict Mode (locked during active Strict Focus Session) */}
        <View style={styles.card}>
          <View style={styles.switchRow}>
            <View style={styles.switchTextWrap}>
              <Text style={styles.cardTitle}>Strict Mode</Text>
              <Text style={styles.cardSubtitle}>
                {strictLockedSession
                  ? 'Locked until your current Focus Session finishes.'
                  : 'Protects Sober inside Settings, Package Installer & Device Care while keeping Wi-Fi and Bluetooth usable.'}
              </Text>
            </View>
            <Switch
              value={snapshot.settings.strictMode}
              onValueChange={toggleStrictMode}
              disabled={strictLockedSession}
              trackColor={{
                false: M3_COLORS.surfaceContainerHighest,
                true: M3_COLORS.primary,
              }}
              thumbColor={
                snapshot.settings.strictMode
                  ? M3_COLORS.onPrimary
                  : M3_COLORS.outline
              }
              style={styles.switchControl}
            />
          </View>
        </View>

        {/* Today's Intercepts + Optional AI Pattern Mirror */}
        <View style={styles.card}>
          <View style={styles.metricRow}>
            <View>
              <Text style={styles.cardSubtitle}>Intercepts today</Text>
              <Text style={styles.metricNumber}>{interceptsToday}</Text>
            </View>
            <View style={styles.metricIcon}>
              <MaterialIcons
                name="pan-tool"
                size={24}
                color={M3_COLORS.primary}
              />
            </View>
          </View>

          {hasAiKey ? (
            <View style={styles.mirrorBox}>
              <View style={styles.mirrorHeader}>
                <Text style={styles.mirrorLabel}>Pattern Mirror</Text>
                <Pressable
                  onPress={() => void handleRefreshMirror()}
                  disabled={mirrorLoading}
                >
                  <Text style={styles.mirrorAction}>
                    {mirrorLoading ? 'Analyzing...' : 'Refresh'}
                  </Text>
                </Pressable>
              </View>
              <Text style={styles.mirrorBody}>
                {snapshot.settings.aiDailyMirror?.text ||
                  'Tap Refresh for a 2-sentence summary of when distractions peak today.'}
              </Text>
              {mirrorError ? (
                <Text style={styles.errorText}>{mirrorError}</Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>

      <AiSettingsModal
        visible={aiModalVisible}
        onClose={() => setAiModalVisible(false)}
        onSaved={reloadState}
      />
    </SafeAreaView>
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
    padding: 18,
    paddingBottom: 32,
    gap: 14,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  brandGroup: {
    flex: 1,
    minWidth: 0,
  },
  appTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 26,
    fontWeight: '700',
  },
  appSubtitle: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  aiChip: {
    maxWidth: 145,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: M3_SHAPE.full,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  aiChipIdle: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
  },
  aiChipActive: {
    backgroundColor: M3_COLORS.primaryContainer,
  },
  aiChipText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  setupBanner: {
    backgroundColor: M3_COLORS.tertiaryContainer,
    borderRadius: M3_SHAPE.large,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  setupTextWrap: {
    flex: 1,
  },
  setupTitle: {
    color: M3_COLORS.onTertiaryContainer,
    fontSize: 15,
    fontWeight: '700',
  },
  setupBody: {
    color: M3_COLORS.onTertiaryContainer,
    fontSize: 12,
    marginTop: 2,
    opacity: 0.92,
  },
  heroCard: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.extraLarge,
    padding: 20,
    gap: 12,
  },
  heroCardActive: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
  },
  heroHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: M3_SHAPE.full,
  },
  statusPillReady: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
  statusPillLive: {
    backgroundColor: M3_COLORS.successContainer,
  },
  statusPillActive: {
    backgroundColor: M3_COLORS.primaryContainer,
  },
  statusPillText: {
    color: M3_COLORS.onSecondaryContainer,
    fontSize: 12,
    fontWeight: '600',
  },
  modeLabel: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  heroTimer: {
    color: M3_COLORS.onSurface,
    fontSize: 38,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  heroSubtext: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 18,
  },
  sessionInput: {
    minHeight: 48,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    paddingHorizontal: 14,
    color: M3_COLORS.onSurface,
    fontSize: 14,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetBtn: {
    flex: 1,
    paddingHorizontal: 6,
  },
  card: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 18,
    gap: 12,
  },
  rowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  linkText: {
    color: M3_COLORS.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  appChip: {
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  appChipBlocked: {
    backgroundColor: M3_COLORS.primaryContainer,
  },
  appChipText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    fontWeight: '600',
  },
  appChipTextBlocked: {
    color: M3_COLORS.onPrimaryContainer,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  switchTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  cardTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 16,
    fontWeight: '600',
  },
  cardSubtitle: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 18,
  },
  switchControl: {
    flexShrink: 0,
  },
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metricNumber: {
    color: M3_COLORS.primary,
    fontSize: 36,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  metricIcon: {
    width: 48,
    height: 48,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mirrorBox: {
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    padding: 14,
    gap: 6,
  },
  mirrorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  mirrorLabel: {
    color: M3_COLORS.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  mirrorAction: {
    color: M3_COLORS.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  mirrorBody: {
    color: M3_COLORS.onSurface,
    fontSize: 13,
    lineHeight: 19,
  },
  errorText: {
    color: M3_COLORS.error,
    fontSize: 12,
  },
});
