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
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  clearBorrowedMinutesToday,
  getBorrowedMinutesToday,
  getInterceptCountToday,
  getInterceptEventsToday,
  getPermissionStatuses,
  PermissionStatuses,
} from '../../modules/guardian-blocker';
import {
  generateDailyPatternMirror,
  generateDynamicFrictionPool,
  getStoredApiKey,
} from '../ai/byokClient';
import { AiSettingsModal } from '../components/AiSettingsModal';
import { TactileButton } from '../components/TactileButton';
import {
  getGuardianSnapshot,
  GuardianStateSnapshot,
  pullQuickTileFocusState,
  setSetting,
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
  const navigation = useNavigation<any>();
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
    getBorrowedMinutesToday()
  );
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
    setSnapshot(next);
    setFocusLabelInput(next.settings.focusLabel);
    setInterceptsToday(getInterceptCountToday());
    setBorrowedMinutes(getBorrowedMinutesToday());
    setPermissions(getPermissionStatuses());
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

  const handleSessionCompleted = useCallback(() => {
    clearBorrowedMinutesToday();
    setSetting('focus_end_epoch_ms', '0');
    reloadState();
  }, [reloadState]);

  const startFocusSession = (minutes: number) => {
    const cleanLabel = focusLabelInput.trim() || 'Deep Focus';
    const debt = getBorrowedMinutesToday();
    const totalMinutes = minutes + debt;
    const endMs = Date.now() + totalMinutes * 60 * 1000;
    setSetting('focus_label', cleanLabel);
    setSetting('focus_end_epoch_ms', String(endMs));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    reloadState();

    if (hasAiKey) {
      void generateDynamicFrictionPool(cleanLabel)
        .then(() => reloadState())
        .catch(() => {});
    }
  };

  const endFocusSession = () => {
    if (snapshot.settings.strictMode) return;
    setSetting('focus_end_epoch_ms', '0');
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    reloadState();
  };

  const toggleStrictMode = (nextVal: boolean) => {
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
  const activePackageCount = snapshot.packages.filter((p) => p.enabled).length;
  const activeUrlCount = snapshot.urls.filter((u) => u.enabled).length;
  const activeShortsCount = snapshot.settings.blockedShortPlatforms.length;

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
              {activePackageCount} apps · {activeShortsCount} feeds ·{' '}
              {activeUrlCount} URLs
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

        {/* Non-blocking Permissions Prompt */}
        {corePermissionsMissing ? (
          <Pressable
            onPress={onOpenPermissions}
            style={styles.setupBanner}
            accessibilityRole="button"
          >
            <MaterialIcons
              name="shield"
              size={22}
              color={M3_COLORS.onTertiaryContainer}
            />
            <View style={styles.setupTextWrap}>
              <Text style={styles.setupTitle}>Finish shield permissions</Text>
              <Text style={styles.setupBody}>
                Enable Accessibility & Overlay so Sober can block apps in 0ms.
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
          <View style={styles.debtBanner}>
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
                Added automatically onto your next Focus Session. Locks clear
                when your screen turns off.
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
                  : styles.statusPillReady,
              ]}
            >
              <MaterialIcons
                name={isFocusActive ? 'bolt' : 'shield'}
                size={15}
                color={
                  isFocusActive
                    ? M3_COLORS.onPrimaryContainer
                    : M3_COLORS.onSecondaryContainer
                }
              />
              <Text
                style={[
                  styles.statusPillText,
                  isFocusActive && { color: M3_COLORS.onPrimaryContainer },
                ]}
              >
                {isFocusActive ? 'Focus Session Active' : 'Shield Armed'}
              </Text>
            </View>

            <Text style={styles.modeLabel}>
              {snapshot.settings.frictionMode === 'hard_lock'
                ? 'Hard Lock'
                : 'Friction Gate'}
            </Text>
          </View>

          <FocusCountdownText
            endEpochMs={snapshot.settings.focusEndEpochMs}
            onCompleted={handleSessionCompleted}
          />
          <Text style={styles.heroSubtext}>
            {isFocusActive
              ? `${snapshot.settings.focusLabel} · Play Store & extra browsers locked`
              : borrowedMinutes > 0
                ? `Next session includes +${borrowedMinutes}m borrowed time payback.`
                : 'Quick toggle anytime from your Android Quick Settings tile.'}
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
            <TactileButton
              label={borrowedMinutes > 0 ? `${25 + borrowedMinutes}m` : '25 min'}
              variant="filled"
              onPress={() => startFocusSession(25)}
              haptic="none"
              style={styles.presetBtn}
            />
            <TactileButton
              label={borrowedMinutes > 0 ? `${60 + borrowedMinutes}m` : '1 hr'}
              variant="filled"
              onPress={() => startFocusSession(60)}
              haptic="none"
              style={styles.presetBtn}
            />
            <TactileButton
              label={
                borrowedMinutes > 0 ? `${180 + borrowedMinutes}m` : '3 hr'
              }
              variant="filled"
              onPress={() => startFocusSession(180)}
              haptic="none"
              style={styles.presetBtn}
            />
          </View>

          {isFocusActive ? (
            <TactileButton
              label={
                snapshot.settings.strictMode
                  ? 'Strict Mode Locked'
                  : 'End Session'
              }
              variant="outlined"
              icon={snapshot.settings.strictMode ? 'lock' : 'stop'}
              disabled={snapshot.settings.strictMode}
              onPress={endFocusSession}
              haptic="none"
            />
          ) : null}
        </View>

        {/* Smart Strict Mode Switch Row */}
        <View style={styles.card}>
          <View style={styles.switchRow}>
            <View style={styles.switchTextWrap}>
              <Text style={styles.cardTitle}>Strict Mode</Text>
              <Text style={styles.cardSubtitle}>
                Blocks tampering with Sober inside Settings while keeping Wi-Fi
                and Bluetooth accessible.
              </Text>
            </View>
            <Switch
              value={snapshot.settings.strictMode}
              onValueChange={toggleStrictMode}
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

        {/* Sanitized Clients */}
        <Text style={styles.sectionLabel}>Sanitized Clients</Text>
        <View style={styles.clientsRow}>
          <Pressable
            onPress={() => navigation.navigate('CleanIG')}
            style={styles.clientCard}
            accessibilityRole="button"
          >
            <View style={styles.clientIconWrap}>
              <MaterialIcons
                name="chat-bubble-outline"
                size={22}
                color={M3_COLORS.onSecondaryContainer}
              />
            </View>
            <Text style={styles.clientTitle}>Clean IG</Text>
            <Text style={styles.clientSub}>DMs & Stories only</Text>
          </Pressable>

          <Pressable
            onPress={() => navigation.navigate('CleanYT')}
            style={styles.clientCard}
            accessibilityRole="button"
          >
            <View style={styles.clientIconWrap}>
              <MaterialIcons
                name="play-circle-outline"
                size={22}
                color={M3_COLORS.onSecondaryContainer}
              />
            </View>
            <Text style={styles.clientTitle}>Clean YT</Text>
            <Text style={styles.clientSub}>Search & Player only</Text>
          </Pressable>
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
  debtBanner: {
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
    paddingHorizontal: 10,
  },
  card: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 18,
    gap: 12,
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
  sectionLabel: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
    marginLeft: 4,
  },
  clientsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  clientCard: {
    flex: 1,
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 16,
    gap: 8,
  },
  clientIconWrap: {
    width: 44,
    height: 44,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.secondaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clientTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 16,
    fontWeight: '600',
  },
  clientSub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
  },
});
