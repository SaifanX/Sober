import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  AppState,
  Modal,
  PermissionsAndroid,
  Platform,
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
  getUnlocksToday,
  PermissionStatuses,
  previewOverlay,
} from '../../modules/guardian-blocker';
import {
  generateDailyPatternMirror,
  getStoredApiKey,
} from '../ai/byokClient';
import { AiSettingsModal } from '../components/AiSettingsModal';
import { TactileButton } from '../components/TactileButton';
import {
  applySocialShieldPreset,
  getGuardianSnapshot,
  GuardianStateSnapshot,
  pullQuickTileFocusState,
  setSetting,
} from '../db/database';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

interface DashboardScreenProps {
  onOpenPermissions: () => void;
}

const FOCUS_DURATIONS = [15, 25, 45, 60];
const GOAL_PRESETS = ['Deep Work', 'Study', 'Reading', 'Sleep'];

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '00:00:00';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

function activeScheduleName(snapshot: GuardianStateSnapshot): string | null {
  const now = new Date();
  const minNow = now.getHours() * 60 + now.getMinutes();
  const dayIdx = now.getDay();
  const todayBit = 1 << dayIdx;
  const yestBit = 1 << ((dayIdx + 6) % 7);

  for (const rule of snapshot.settings.schedules) {
    if (!rule.enabled) continue;
    if (rule.startMinutes < rule.endMinutes) {
      if (
        (rule.daysMask & todayBit) !== 0 &&
        minNow >= rule.startMinutes &&
        minNow < rule.endMinutes
      ) {
        return rule.label;
      }
    } else if (rule.startMinutes > rule.endMinutes) {
      if (
        ((rule.daysMask & todayBit) !== 0 && minNow >= rule.startMinutes) ||
        ((rule.daysMask & yestBit) !== 0 && minNow < rule.endMinutes)
      ) {
        return rule.label;
      }
    }
  }
  return null;
}

const FocusCountdownText = memo(function FocusCountdownText({
  endEpochMs,
  scheduleLabel,
  onCompleted,
}: {
  endEpochMs: number;
  scheduleLabel: string | null;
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

  if (isActive) {
    return <Text style={styles.heroTimer}>{formatCountdown(remainingMs)}</Text>;
  }

  return (
    <Text style={styles.heroStandbyTitle}>
      {scheduleLabel ? scheduleLabel : 'Shield Armed'}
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
  const [unlocksToday, setUnlocksToday] = useState<number>(() =>
    getUnlocksToday()
  );
  const [borrowedMinutes, setBorrowedMinutes] = useState<number>(() =>
    getBorrowedMinutes()
  );
  const [serviceLive, setServiceLive] = useState<boolean>(false);
  const [selectedMinutes, setSelectedMinutes] = useState<number>(25);
  const [goalModalVisible, setGoalModalVisible] = useState<boolean>(false);
  const [goalDraft, setGoalDraft] = useState<string>(
    snapshot.settings.focusLabel
  );
  const [hasAiKey, setHasAiKey] = useState(false);
  const [aiModalVisible, setAiModalVisible] = useState(false);
  const [mirrorLoading, setMirrorLoading] = useState(false);
  const [mirrorError, setMirrorError] = useState<string | null>(null);

  const reloadState = useCallback(() => {
    pullQuickTileFocusState();
    const next = getGuardianSnapshot();
    const perms = getPermissionStatuses();
    const hb = getLastServiceHeartbeatMs();
    setSnapshot(next);
    setGoalDraft(next.settings.focusLabel);
    setInterceptsToday(getInterceptCountToday());
    setUnlocksToday(getUnlocksToday());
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
  const activeSchedule = activeScheduleName(snapshot);

  const handleSessionCompleted = useCallback(() => {
    pullQuickTileFocusState();
    const latest = getGuardianSnapshot();
    if (latest.settings.focusEndEpochMs <= Date.now()) {
      setSetting('focus_end_epoch_ms', '0');
    }
    reloadState();
  }, [reloadState]);

  const ensureNotificationPermission = async () => {
    if (Platform.OS !== 'android' || Platform.Version < 33) return;
    if (permissions.notifications) return;
    try {
      await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
      );
    } catch {
      // Optional quiet notification; ignore denial
    }
  };

  const startFocusSession = async (minutes: number) => {
    await ensureNotificationPermission();
    const cleanLabel = snapshot.settings.focusLabel.trim() || 'Deep Work';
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

  const handleTestOverlay = () => {
    if (!permissions.overlay) {
      onOpenPermissions();
      return;
    }
    previewOverlay();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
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

  const pkgMap = new Map(
    snapshot.packages.map((p) => [p.packageName, p.enabled])
  );
  const igFullBlocked = Boolean(pkgMap.get('com.instagram.android'));
  const ytFullBlocked = Boolean(pkgMap.get('com.google.android.youtube'));
  const hasSurgicalFeeds =
    snapshot.settings.blockedShortPlatforms.includes('ig_reels') ||
    snapshot.settings.blockedShortPlatforms.includes('yt_shorts');

  const socialMode: 'surgical' | 'full' | 'custom' =
    !igFullBlocked && !ytFullBlocked && hasSurgicalFeeds
      ? 'surgical'
      : igFullBlocked && ytFullBlocked
        ? 'full'
        : 'custom';

  const modeLabel =
    snapshot.settings.frictionMode === 'hard_lock'
      ? 'Hard Lock'
      : snapshot.settings.frictionMode === 'friction'
        ? 'Type Phrase'
        : '10s Hold';

  const activeBlockCount = snapshot.packages.filter((p) => p.enabled).length;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Minimal Brand Bar + Health Status Pill */}
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <Text style={styles.appTitle}>Sober</Text>
            <Pressable
              onPress={onOpenPermissions}
              style={[
                styles.healthPill,
                corePermissionsMissing
                  ? styles.healthPillWarn
                  : styles.healthPillOk,
              ]}
            >
              <View
                style={[
                  styles.healthDot,
                  {
                    backgroundColor: corePermissionsMissing
                      ? M3_COLORS.tertiary
                      : M3_COLORS.success,
                  },
                ]}
              />
              <Text
                style={[
                  styles.healthText,
                  {
                    color: corePermissionsMissing
                      ? M3_COLORS.onTertiaryContainer
                      : M3_COLORS.onSuccessContainer,
                  },
                ]}
              >
                {serviceKilledByOs
                  ? 'Stopped'
                  : corePermissionsMissing
                    ? 'Setup'
                    : serviceLive
                      ? 'Live'
                      : 'Ready'}
              </Text>
            </Pressable>
          </View>

          <View style={styles.topActions}>
            <Pressable
              onPress={() => setAiModalVisible(true)}
              style={[
                styles.aiChip,
                hasAiKey ? styles.aiChipActive : styles.aiChipIdle,
              ]}
            >
              <MaterialIcons
                name="auto-awesome"
                size={15}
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
                {hasAiKey ? snapshot.settings.aiModel : 'AI'}
              </Text>
            </Pressable>

            <Pressable
              onPress={onOpenPermissions}
              style={styles.iconButton}
              accessibilityLabel="Shield Permissions"
            >
              <MaterialIcons
                name={corePermissionsMissing ? 'gpp-maybe' : 'verified-user'}
                size={20}
                color={
                  corePermissionsMissing
                    ? M3_COLORS.tertiary
                    : M3_COLORS.primary
                }
              />
            </Pressable>
          </View>
        </View>

        {/* Actionable Banner Only When Needed */}
        {corePermissionsMissing ? (
          <Pressable onPress={onOpenPermissions} style={styles.alertBanner}>
            <MaterialIcons
              name={serviceKilledByOs ? 'warning-amber' : 'shield'}
              size={20}
              color={M3_COLORS.onTertiaryContainer}
            />
            <View style={styles.alertTextWrap}>
              <Text style={styles.alertTitle}>
                {serviceKilledByOs
                  ? 'Android stopped the background blocker'
                  : '2 permissions needed to block apps'}
              </Text>
              <Text style={styles.alertBody}>
                Tap to enable Accessibility & Display Over Apps.
              </Text>
            </View>
            <MaterialIcons
              name="chevron-right"
              size={20}
              color={M3_COLORS.onTertiaryContainer}
            />
          </Pressable>
        ) : null}

        {/* Hero Focus Instrument */}
        <View
          style={[
            styles.heroCard,
            (isFocusActive || activeSchedule) && styles.heroCardActive,
          ]}
        >
          <View style={styles.heroTopRow}>
            <Pressable
              onPress={() => setGoalModalVisible(true)}
              style={styles.goalPill}
            >
              <MaterialIcons
                name="flag"
                size={14}
                color={M3_COLORS.onSecondaryContainer}
              />
              <Text style={styles.goalPillText}>
                {snapshot.settings.focusLabel}
              </Text>
              <MaterialIcons
                name="edit"
                size={12}
                color={M3_COLORS.onSecondaryContainer}
              />
            </Pressable>

            <Pressable
              onPress={() =>
                navigation.navigate('Rules', { initialSection: 'protection' })
              }
              style={styles.modeChip}
            >
              <Text style={styles.modeChipText}>{modeLabel}</Text>
            </Pressable>
          </View>

          <FocusCountdownText
            endEpochMs={snapshot.settings.focusEndEpochMs}
            scheduleLabel={activeSchedule}
            onCompleted={handleSessionCompleted}
          />

          <Text style={styles.heroSub}>
            {isFocusActive
              ? 'Play Store & unmapped browsers locked'
              : activeSchedule
                ? 'Active by schedule · Rules & feeds enforced'
                : `${activeBlockCount} apps blocked · ${snapshot.settings.blockedShortPlatforms.length} short feeds guarded`}
          </Text>

          {!isFocusActive ? (
            <>
              <View style={styles.durationRow}>
                {FOCUS_DURATIONS.map((mins) => {
                  const selected = selectedMinutes === mins;
                  return (
                    <Pressable
                      key={mins}
                      onPress={() => {
                        setSelectedMinutes(mins);
                        void Haptics.impactAsync(
                          Haptics.ImpactFeedbackStyle.Light
                        );
                      }}
                      style={[
                        styles.durPill,
                        selected && styles.durPillSelected,
                      ]}
                    >
                      <Text
                        style={[
                          styles.durPillText,
                          selected && styles.durPillTextSelected,
                        ]}
                      >
                        {mins === 60 ? '1 hr' : `${mins}m`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <TactileButton
                label={
                  borrowedMinutes > 0
                    ? `Start ${selectedMinutes + borrowedMinutes}m (${selectedMinutes}m + ${borrowedMinutes}m debt)`
                    : `Start ${selectedMinutes === 60 ? '1 Hour' : `${selectedMinutes}m`} Focus`
                }
                variant="filled"
                icon="bolt"
                onPress={() => void startFocusSession(selectedMinutes)}
                haptic="none"
              />
            </>
          ) : (
            <TactileButton
              label={
                strictLockedSession ? 'Strict Mode Locked' : 'End Focus Session'
              }
              variant="outlined"
              icon={strictLockedSession ? 'lock' : 'stop'}
              disabled={strictLockedSession}
              onPress={endFocusSession}
              haptic="none"
            />
          )}
        </View>

        {/* Social App Strategy: Surgical vs Total Lockout */}
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionLabel}>INSTAGRAM & YOUTUBE MODE</Text>
            <Pressable
              onPress={() =>
                navigation.navigate('Rules', { initialSection: 'feeds' })
              }
            >
              <Text style={styles.sectionAction}>Customize</Text>
            </Pressable>
          </View>

          <View style={styles.strategyRow}>
            <Pressable
              onPress={() => {
                applySocialShieldPreset('surgical');
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                reloadState();
              }}
              style={[
                styles.strategyCard,
                socialMode === 'surgical' && styles.strategyCardSelected,
              ]}
            >
              <View style={styles.strategyTop}>
                <MaterialIcons
                  name="filter-center-focus"
                  size={20}
                  color={
                    socialMode === 'surgical'
                      ? M3_COLORS.onPrimaryContainer
                      : M3_COLORS.onSurfaceVariant
                  }
                />
                {socialMode === 'surgical' ? (
                  <View style={styles.activeDot} />
                ) : null}
              </View>
              <Text
                style={[
                  styles.strategyTitle,
                  socialMode === 'surgical' && styles.strategyTitleSelected,
                ]}
              >
                Surgical Shield
              </Text>
              <Text style={styles.strategyDesc}>
                Keep DMs & Search open; cover Reels, Explore & Shorts.
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                applySocialShieldPreset('full_lock');
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                reloadState();
              }}
              style={[
                styles.strategyCard,
                socialMode === 'full' && styles.strategyCardSelected,
              ]}
            >
              <View style={styles.strategyTop}>
                <MaterialIcons
                  name="lock"
                  size={20}
                  color={
                    socialMode === 'full'
                      ? M3_COLORS.onPrimaryContainer
                      : M3_COLORS.onSurfaceVariant
                  }
                />
                {socialMode === 'full' ? (
                  <View style={styles.activeDot} />
                ) : null}
              </View>
              <Text
                style={[
                  styles.strategyTitle,
                  socialMode === 'full' && styles.strategyTitleSelected,
                ]}
              >
                Total Lockout
              </Text>
              <Text style={styles.strategyDesc}>
                Block Instagram & YouTube immediately on open.
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Asymmetric Bento Grid: Intercepts Today | Strict Mode + Preview */}
        <View style={styles.bentoRow}>
          <View style={styles.metricTile}>
            <Text style={styles.tileEyebrow}>INTERCEPTS TODAY</Text>
            <Text style={styles.metricBig}>{interceptsToday}</Text>
            <Text style={styles.tileSub}>
              {borrowedMinutes > 0
                ? `${borrowedMinutes}m debt queued`
                : `${unlocksToday} passes used`}
            </Text>
          </View>

          <View style={styles.rightStack}>
            <Pressable
              onPress={() => toggleStrictMode(!snapshot.settings.strictMode)}
              disabled={strictLockedSession}
              style={[
                styles.toolTile,
                snapshot.settings.strictMode && styles.toolTileActive,
              ]}
            >
              <View style={styles.toolTileHeader}>
                <Text style={styles.toolTileTitle}>Strict Mode</Text>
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
                />
              </View>
              <Text style={styles.toolTileSub} numberOfLines={2}>
                {strictLockedSession
                  ? 'Locked for session'
                  : 'Guards Settings & Uninstall'}
              </Text>
            </Pressable>

            <Pressable onPress={handleTestOverlay} style={styles.toolTile}>
              <View style={styles.toolTileHeader}>
                <Text style={styles.toolTileTitle}>Test Lock Screen</Text>
                <MaterialIcons
                  name="visibility"
                  size={18}
                  color={M3_COLORS.primary}
                />
              </View>
              <Text style={styles.toolTileSub}>
                Preview {modeLabel} right now
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Optional BYOK AI Pattern Mirror */}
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
                'Tap Refresh for a concise summary of when distractions peak today.'}
            </Text>
            {mirrorError ? (
              <Text style={styles.errorText}>{mirrorError}</Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      {/* Edit Focus Goal Modal */}
      <Modal
        visible={goalModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setGoalModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Session Intent</Text>
            <View style={styles.presetGoalRow}>
              {GOAL_PRESETS.map((g) => (
                <Pressable
                  key={g}
                  onPress={() => setGoalDraft(g)}
                  style={[
                    styles.presetGoalChip,
                    goalDraft === g && styles.presetGoalChipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.presetGoalText,
                      goalDraft === g && styles.presetGoalTextActive,
                    ]}
                  >
                    {g}
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              value={goalDraft}
              onChangeText={setGoalDraft}
              placeholder="Custom intent..."
              placeholderTextColor={M3_COLORS.outline}
              style={styles.modalInput}
            />
            <View style={styles.modalBtnRow}>
              <TactileButton
                label="Cancel"
                variant="text"
                onPress={() => setGoalModalVisible(false)}
                style={styles.flexBtn}
              />
              <TactileButton
                label="Save"
                variant="filled"
                onPress={() => {
                  setSetting('focus_label', goalDraft.trim() || 'Deep Work');
                  setGoalModalVisible(false);
                  reloadState();
                }}
                style={styles.flexBtn}
              />
            </View>
          </View>
        </View>
      </Modal>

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
    gap: 16,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  appTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  healthPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: M3_SHAPE.full,
  },
  healthPillOk: {
    backgroundColor: M3_COLORS.successContainer,
  },
  healthPillWarn: {
    backgroundColor: M3_COLORS.tertiaryContainer,
  },
  healthDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  healthText: {
    fontSize: 12,
    fontWeight: '700',
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  aiChip: {
    maxWidth: 132,
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: M3_SHAPE.full,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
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
    width: 40,
    height: 40,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertBanner: {
    backgroundColor: M3_COLORS.tertiaryContainer,
    borderRadius: M3_SHAPE.large,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  alertTextWrap: {
    flex: 1,
  },
  alertTitle: {
    color: M3_COLORS.onTertiaryContainer,
    fontSize: 14,
    fontWeight: '700',
  },
  alertBody: {
    color: M3_COLORS.onTertiaryContainer,
    fontSize: 12,
    opacity: 0.9,
  },
  heroCard: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.extraLarge,
    padding: 22,
    gap: 14,
  },
  heroCardActive: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: 'rgba(168, 199, 250, 0.25)',
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  goalPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: M3_COLORS.secondaryContainer,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: M3_SHAPE.full,
  },
  goalPillText: {
    color: M3_COLORS.onSecondaryContainer,
    fontSize: 12,
    fontWeight: '700',
  },
  modeChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
  },
  modeChipText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  heroTimer: {
    color: M3_COLORS.primary,
    fontSize: 44,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: -1,
    marginTop: 2,
  },
  heroStandbyTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 32,
    fontWeight: '700',
    letterSpacing: -0.6,
    marginTop: 2,
  },
  heroSub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 18,
  },
  durationRow: {
    flexDirection: 'row',
    gap: 8,
  },
  durPill: {
    flex: 1,
    minHeight: 40,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  durPillSelected: {
    backgroundColor: M3_COLORS.primaryContainer,
  },
  durPillText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  durPillTextSelected: {
    color: M3_COLORS.onPrimaryContainer,
  },
  sectionBlock: {
    gap: 10,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  sectionLabel: {
    color: M3_COLORS.outline,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  sectionAction: {
    color: M3_COLORS.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  strategyRow: {
    flexDirection: 'row',
    gap: 10,
  },
  strategyCard: {
    flex: 1,
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 14,
    gap: 6,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  strategyCardSelected: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    borderColor: M3_COLORS.primary,
  },
  strategyTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  activeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: M3_COLORS.primary,
  },
  strategyTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 14,
    fontWeight: '700',
    marginTop: 2,
  },
  strategyTitleSelected: {
    color: M3_COLORS.primary,
  },
  strategyDesc: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 16,
  },
  bentoRow: {
    flexDirection: 'row',
    gap: 10,
  },
  metricTile: {
    flex: 1,
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 16,
    justifyContent: 'space-between',
  },
  tileEyebrow: {
    color: M3_COLORS.outline,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  metricBig: {
    color: M3_COLORS.primary,
    fontSize: 44,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginVertical: 6,
  },
  tileSub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
  },
  rightStack: {
    flex: 1.25,
    gap: 10,
  },
  toolTile: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 14,
    gap: 4,
  },
  toolTileActive: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
  },
  toolTileHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  toolTileTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 14,
    fontWeight: '600',
  },
  toolTileSub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 16,
  },
  mirrorBox: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 16,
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.extraLarge,
    padding: 20,
    gap: 14,
  },
  modalTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 18,
    fontWeight: '700',
  },
  presetGoalRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetGoalChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
  },
  presetGoalChipActive: {
    backgroundColor: M3_COLORS.primaryContainer,
  },
  presetGoalText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    fontWeight: '600',
  },
  presetGoalTextActive: {
    color: M3_COLORS.onPrimaryContainer,
  },
  modalInput: {
    minHeight: 48,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    paddingHorizontal: 14,
    color: M3_COLORS.onSurface,
    fontSize: 14,
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flexBtn: {
    flex: 1,
  },
});
