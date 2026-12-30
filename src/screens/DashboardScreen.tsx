import React, { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import {
  getInterceptCountToday,
  getInterceptEventsToday,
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
  setSetting,
} from '../db/database';
import { COLORS, MONO_FONT, RADIUS } from '../theme/tokens';

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '00:00:00';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function DashboardScreen() {
  const navigation = useNavigation<any>();
  const [snapshot, setSnapshot] = useState<GuardianStateSnapshot>(() =>
    getGuardianSnapshot()
  );
  const [interceptsToday, setInterceptsToday] = useState<number>(() =>
    getInterceptCountToday()
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [hasAiKey, setHasAiKey] = useState(false);
  const [aiModalVisible, setAiModalVisible] = useState(false);
  const [mirrorLoading, setMirrorLoading] = useState(false);
  const [mirrorError, setMirrorError] = useState<string | null>(null);
  const [focusLabelInput, setFocusLabelInput] = useState(
    snapshot.settings.focusLabel
  );

  const reloadState = useCallback(() => {
    const next = getGuardianSnapshot();
    setSnapshot(next);
    setFocusLabelInput(next.settings.focusLabel);
    setInterceptsToday(getInterceptCountToday());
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

  const remainingMs = Math.max(
    0,
    snapshot.settings.focusEndEpochMs - nowMs
  );
  const isFocusActive = remainingMs > 0;

  useEffect(() => {
    if (!isFocusActive) return;
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [isFocusActive]);

  const startFocusSession = (minutes: number) => {
    const cleanLabel = focusLabelInput.trim() || 'Deep Focus';
    const endMs = Date.now() + minutes * 60 * 1000;
    setSetting('focus_label', cleanLabel);
    setSetting('focus_end_epoch_ms', String(endMs));
    setNowMs(Date.now());
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    reloadState();

    // Subtly refresh pre-cached friction sentences in background if BYOK key is set
    if (hasAiKey) {
      void generateDynamicFrictionPool(cleanLabel).then(() => reloadState()).catch(() => {});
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
        err instanceof Error ? err.message : 'Failed to generate pattern mirror.'
      );
    } finally {
      setMirrorLoading(false);
    }
  };

  const activePackageCount = snapshot.packages.filter((p) => p.enabled).length;
  const activeUrlCount = snapshot.urls.filter((u) => u.enabled).length;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.topHeader}>
          <View>
            <Text style={styles.brand}>SOBER</Text>
            <Text style={styles.subBrand}>
              {activePackageCount} APPS · {activeUrlCount} URLS ARMED
            </Text>
          </View>
          <TactileButton
            label={hasAiKey ? 'AI: BYOK ON' : 'AI: OFF'}
            variant={hasAiKey ? 'gold' : 'secondary'}
            onPress={() => setAiModalVisible(true)}
            style={styles.aiPill}
          />
        </View>

        {/* Lock Status Strip */}
        <View
          style={[
            styles.statusStrip,
            isFocusActive ? styles.statusStripFocus : styles.statusStripIdle,
          ]}
        >
          <View style={styles.statusRow}>
            <Text
              style={[
                styles.statusBadge,
                { color: isFocusActive ? COLORS.accent : COLORS.gold },
              ]}
            >
              {isFocusActive ? 'FOCUS SESSION ACTIVE' : 'BASELINE SHIELD ARMED'}
            </Text>
            <Text style={styles.modeTag}>
              {snapshot.settings.frictionMode === 'hard_lock'
                ? 'HARD LOCK'
                : 'FRICTION GATE'}
            </Text>
          </View>
          <Text style={styles.timerValue}>
            {isFocusActive ? formatCountdown(remainingMs) : 'READY'}
          </Text>
          <Text style={styles.statusMeta}>
            {isFocusActive
              ? `Session: ${snapshot.settings.focusLabel} · Play Store blocked`
              : 'Always-on native overlay active for selected targets.'}
          </Text>
        </View>

        {/* Single Intercepts Today Counter */}
        <View style={styles.counterCard}>
          <Text style={styles.sectionEyebrow}>INTERCEPTS TODAY</Text>
          <Text style={styles.counterNumber}>{interceptsToday}</Text>
          <Text style={styles.counterSub}>
            Deterministic local intercepts since 00:00
          </Text>
        </View>

        {/* Focus Session Starter */}
        <View style={styles.card}>
          <Text style={styles.sectionEyebrow}>QUICK FOCUS SESSION</Text>
          <TextInput
            value={focusLabelInput}
            onChangeText={setFocusLabelInput}
            onEndEditing={() =>
              setSetting('focus_label', focusLabelInput.trim() || 'Deep Focus')
            }
            placeholder="Session label (e.g. Exam Prep)"
            placeholderTextColor={COLORS.muted}
            style={styles.labelInput}
          />
          <View style={styles.presetRow}>
            <TactileButton
              label="25M"
              variant="primary"
              onPress={() => startFocusSession(25)}
              haptic="none"
              style={styles.presetBtn}
            />
            <TactileButton
              label="1H"
              variant="primary"
              onPress={() => startFocusSession(60)}
              haptic="none"
              style={styles.presetBtn}
            />
            <TactileButton
              label="3H"
              variant="primary"
              onPress={() => startFocusSession(180)}
              haptic="none"
              style={styles.presetBtn}
            />
          </View>
          {isFocusActive ? (
            <TactileButton
              label={
                snapshot.settings.strictMode
                  ? 'STRICT MODE LOCKED'
                  : 'END FOCUS SESSION'
              }
              variant="secondary"
              disabled={snapshot.settings.strictMode}
              onPress={endFocusSession}
              haptic="none"
            />
          ) : null}
        </View>

        {/* Strict Mode Toggle */}
        <View style={styles.switchCard}>
          <View style={styles.switchTextWrap}>
            <Text style={styles.switchTitle}>Strict Mode</Text>
            <Text style={styles.switchDesc}>
              Locks Android Settings and disables early focus session cancellation.
            </Text>
          </View>
          <Switch
            value={snapshot.settings.strictMode}
            onValueChange={toggleStrictMode}
            trackColor={{ false: '#1E293B', true: COLORS.accent }}
            thumbColor={
              snapshot.settings.strictMode ? COLORS.onAccent : COLORS.text
            }
            style={styles.switchControl}
          />
        </View>

        {/* Optional BYOK 2-Sentence Pattern Mirror (No charts, no chat) */}
        {hasAiKey ? (
          <View style={styles.card}>
            <View style={styles.mirrorHeader}>
              <Text style={styles.sectionEyebrow}>DAILY PATTERN MIRROR</Text>
              <Text style={styles.goldTag}>BYOK</Text>
            </View>
            <Text style={styles.mirrorText}>
              {snapshot.settings.aiDailyMirror?.text ||
                'Tap Analyze Today to distill local intercept timestamps into a 2-sentence behavioral check.'}
            </Text>
            {mirrorError ? (
              <Text style={styles.errorText}>{mirrorError}</Text>
            ) : null}
            <TactileButton
              label={mirrorLoading ? 'ANALYZING...' : 'ANALYZE TODAY'}
              variant="secondary"
              disabled={mirrorLoading}
              onPress={() => void handleRefreshMirror()}
            />
          </View>
        ) : null}

        {/* Sanitized Social Launchers */}
        <View style={styles.card}>
          <Text style={styles.sectionEyebrow}>SANITIZED IN-APP CLIENTS</Text>
          <Text style={styles.switchDesc}>
            Access DMs and intentional YouTube search with feeds, Reels, Explore,
            and Shorts stripped.
          </Text>
          <View style={styles.presetRow}>
            <TactileButton
              label="CLEAN IG"
              variant="gold"
              onPress={() => navigation.navigate('CleanIG')}
              style={styles.presetBtn}
            />
            <TactileButton
              label="CLEAN YT"
              variant="gold"
              onPress={() => navigation.navigate('CleanYT')}
              style={styles.presetBtn}
            />
          </View>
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
    backgroundColor: COLORS.bg,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
    gap: 12,
  },
  topHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brand: {
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  subBrand: {
    color: COLORS.muted,
    fontFamily: MONO_FONT,
    fontSize: 11,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  aiPill: {
    paddingHorizontal: 12,
  },
  statusStrip: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderRadius: RADIUS,
    padding: 16,
    gap: 6,
  },
  statusStripFocus: {
    borderColor: COLORS.accent,
  },
  statusStripIdle: {
    borderColor: COLORS.border,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statusBadge: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  modeTag: {
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  timerValue: {
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 32,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statusMeta: {
    color: COLORS.muted,
    fontSize: 12,
  },
  counterCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    padding: 16,
    gap: 4,
  },
  sectionEyebrow: {
    color: COLORS.muted,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  counterNumber: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 36,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  counterSub: {
    color: COLORS.muted,
    fontSize: 12,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    padding: 16,
    gap: 10,
  },
  labelInput: {
    minHeight: 48,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 13,
    paddingHorizontal: 12,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetBtn: {
    flex: 1,
  },
  switchCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  switchTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  switchTitle: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: '700',
  },
  switchDesc: {
    color: COLORS.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  switchControl: {
    flexShrink: 0,
  },
  mirrorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  goldTag: {
    color: COLORS.gold,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  mirrorText: {
    color: COLORS.text,
    fontSize: 13,
    lineHeight: 19,
  },
  errorText: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
});
