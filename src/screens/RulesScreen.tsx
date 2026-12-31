import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  FrictionMode,
  getAppUsageMinutesToday,
  getInstalledApps,
  InstalledAppInfo,
  ShortPlatformKey,
} from '../../modules/guardian-blocker';
import {
  buildRulesFromNaturalLanguage,
  generateDynamicFrictionPool,
  getStoredApiKey,
  ProposedRuleDiff,
} from '../ai/byokClient';
import { TactileButton } from '../components/TactileButton';
import {
  getGuardianSnapshot,
  GuardianStateSnapshot,
  removeBlockedUrl,
  rotateSentenceFromPool,
  setAppDailyLimit,
  setSetting,
  toggleShortPlatform,
  upsertBlockedPackage,
  upsertBlockedUrl,
} from '../db/database';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

const SUGGESTED_PACKAGES: InstalledAppInfo[] = [
  { label: 'Instagram', packageName: 'com.instagram.android' },
  { label: 'YouTube', packageName: 'com.google.android.youtube' },
];

const SHORT_FEED_TOGGLES: Array<{
  key: ShortPlatformKey;
  label: string;
  sub: string;
}> = [
  {
    key: 'ig_reels',
    label: 'Instagram Reels',
    sub: 'Bounces back from Reels inside native Instagram',
  },
  {
    key: 'ig_explore',
    label: 'Instagram Explore',
    sub: 'Blocks Explore & Search feed inside native Instagram',
  },
  {
    key: 'yt_shorts',
    label: 'YouTube Shorts',
    sub: 'Bounces back from Shorts inside YouTube & browsers',
  },
  {
    key: 'snap_spotlight',
    label: 'Snapchat Spotlight',
    sub: 'Blocks Spotlight & Discover feeds inside Snapchat',
  },
  {
    key: 'reddit_shorts',
    label: 'Reddit Vertical Video',
    sub: 'Blocks full-screen video feed inside Reddit',
  },
];

const LIMIT_CYCLE = [0, 15, 30, 60];

function nextLimitValue(current: number): number {
  const idx = LIMIT_CYCLE.indexOf(current);
  if (idx === -1) return 15;
  return LIMIT_CYCLE[(idx + 1) % LIMIT_CYCLE.length];
}

const InstalledAppRow = memo(function InstalledAppRow({
  app,
  isBlocked,
  limitMins,
  usedMins,
  onToggle,
  onCycleLimit,
}: {
  app: InstalledAppInfo;
  isBlocked: boolean;
  limitMins: number;
  usedMins: number;
  onToggle: (app: InstalledAppInfo, next: boolean) => void;
  onCycleLimit: (app: InstalledAppInfo, nextMins: number) => void;
}) {
  return (
    <View style={styles.appRowCard}>
      <View style={styles.itemTextWrap}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {app.label}
        </Text>
        <Text
          style={styles.pkgText}
          numberOfLines={1}
          ellipsizeMode="middle"
        >
          {usedMins > 0 ? `${usedMins}m today · ` : ''}
          {app.packageName}
        </Text>
      </View>

      {!isBlocked ? (
        <Pressable
          onPress={() => onCycleLimit(app, nextLimitValue(limitMins))}
          style={[
            styles.limitChip,
            limitMins > 0 && styles.limitChipActive,
          ]}
        >
          <Text
            style={[
              styles.limitChipText,
              limitMins > 0 && styles.limitChipTextActive,
            ]}
          >
            {limitMins > 0 ? `${limitMins}m/d` : 'Limit'}
          </Text>
        </Pressable>
      ) : null}

      <Switch
        value={isBlocked}
        onValueChange={(val) => onToggle(app, val)}
        trackColor={{
          false: M3_COLORS.surfaceContainerHighest,
          true: M3_COLORS.primary,
        }}
        thumbColor={isBlocked ? M3_COLORS.onPrimary : M3_COLORS.outline}
        style={styles.switchControl}
      />
    </View>
  );
});

export function RulesScreen() {
  const [snapshot, setSnapshot] = useState<GuardianStateSnapshot>(() =>
    getGuardianSnapshot()
  );
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>([]);
  const [usageMinutes, setUsageMinutes] = useState<Record<string, number>>({});
  const [appFilter, setAppFilter] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [sentenceDraft, setSentenceDraft] = useState(
    snapshot.settings.unlockSentence
  );
  const [hasAiKey, setHasAiKey] = useState(false);
  const [nlPrompt, setNlPrompt] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlError, setNlError] = useState<string | null>(null);
  const [proposedDiff, setProposedDiff] = useState<ProposedRuleDiff | null>(null);
  const [poolLoading, setPoolLoading] = useState(false);

  const reload = useCallback(() => {
    const next = getGuardianSnapshot();
    setSnapshot(next);
    setSentenceDraft(next.settings.unlockSentence);
    void getStoredApiKey().then((k) => setHasAiKey(Boolean(k)));
    void getAppUsageMinutesToday().then(setUsageMinutes);
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload])
  );

  useEffect(() => {
    void getInstalledApps().then(setInstalledApps);
  }, []);

  const blockedPackageMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const pkg of snapshot.packages) {
      map.set(pkg.packageName, pkg.enabled);
    }
    return map;
  }, [snapshot.packages]);

  const shortPlatformSet = useMemo(
    () => new Set(snapshot.settings.blockedShortPlatforms),
    [snapshot.settings.blockedShortPlatforms]
  );

  const mergedApps = useMemo(() => {
    const byPkg = new Map<string, InstalledAppInfo>();
    for (const s of SUGGESTED_PACKAGES) {
      byPkg.set(s.packageName, s);
    }
    for (const app of installedApps) {
      byPkg.set(app.packageName, app);
    }
    for (const saved of snapshot.packages) {
      if (!byPkg.has(saved.packageName)) {
        byPkg.set(saved.packageName, {
          label: saved.label,
          packageName: saved.packageName,
        });
      }
    }

    const q = appFilter.trim().toLowerCase();
    const list = Array.from(byPkg.values()).filter((app) => {
      if (!q) return true;
      return (
        app.label.toLowerCase().includes(q) ||
        app.packageName.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      const aBlocked = blockedPackageMap.get(a.packageName) ? 1 : 0;
      const bBlocked = blockedPackageMap.get(b.packageName) ? 1 : 0;
      if (aBlocked !== bBlocked) return bBlocked - aBlocked;
      const aLimited = snapshot.settings.dailyLimits[a.packageName] ? 1 : 0;
      const bLimited = snapshot.settings.dailyLimits[b.packageName] ? 1 : 0;
      if (aLimited !== bLimited) return bLimited - aLimited;
      const aUsed = usageMinutes[a.packageName] ?? 0;
      const bUsed = usageMinutes[b.packageName] ?? 0;
      if (aUsed !== bUsed) return bUsed - aUsed;
      return a.label.localeCompare(b.label);
    });
    return list;
  }, [
    installedApps,
    snapshot.packages,
    snapshot.settings.dailyLimits,
    blockedPackageMap,
    usageMinutes,
    appFilter,
  ]);

  const handleSelectMode = (mode: FrictionMode) => {
    setSetting('friction_mode', mode);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    reload();
  };

  const handleTogglePackage = useCallback(
    (app: InstalledAppInfo, enabled: boolean) => {
      upsertBlockedPackage(app.packageName, app.label, enabled);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      reload();
    },
    [reload]
  );

  const handleCycleLimit = useCallback(
    (app: InstalledAppInfo, nextMins: number) => {
      setAppDailyLimit(app.packageName, nextMins);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      reload();
    },
    [reload]
  );

  const handleAddUrl = () => {
    if (upsertBlockedUrl(urlInput, true)) {
      setUrlInput('');
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      reload();
    }
  };

  const handleGeneratePool = async () => {
    setPoolLoading(true);
    try {
      await generateDynamicFrictionPool(snapshot.settings.focusLabel);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      reload();
    } catch {
      // Keep existing phrase intact
    } finally {
      setPoolLoading(false);
    }
  };

  const handleRotatePool = () => {
    const next = rotateSentenceFromPool();
    if (next) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      reload();
    }
  };

  const handleBuildRulesFromNl = async () => {
    if (!nlPrompt.trim()) return;
    setNlLoading(true);
    setNlError(null);
    setProposedDiff(null);
    try {
      const diff = await buildRulesFromNaturalLanguage(
        nlPrompt.trim(),
        mergedApps
      );
      setProposedDiff(diff);
    } catch (err) {
      setNlError(
        err instanceof Error ? err.message : 'Unable to parse rule prompt.'
      );
    } finally {
      setNlLoading(false);
    }
  };

  const applyProposedDiff = () => {
    if (!proposedDiff) return;
    for (const pkg of proposedDiff.packagesToBlock) {
      upsertBlockedPackage(pkg.packageName, pkg.label, true);
    }
    for (const url of proposedDiff.urlPatternsToBlock) {
      upsertBlockedUrl(url, true);
    }
    setProposedDiff(null);
    setNlPrompt('');
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    reload();
  };

  const listHeader = (
    <View style={styles.headerContent}>
      <Text style={styles.screenTitle}>Blocklist & Limits</Text>

      {/* 3-Way M3 Segmented Lock Mode */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Unlock Style</Text>
        <View style={styles.segmentedBar}>
          {(
            [
              { key: 'hold_10s', label: '10s Hold' },
              { key: 'friction', label: 'Type Phrase' },
              { key: 'hard_lock', label: 'Hard Lock' },
            ] as const
          ).map((opt) => {
            const active = snapshot.settings.frictionMode === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => handleSelectMode(opt.key)}
                style={[styles.segment, active && styles.segmentSelected]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    active && styles.segmentTextSelected,
                  ]}
                  numberOfLines={1}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {snapshot.settings.frictionMode === 'friction' ? (
          <>
            <Text style={styles.fieldLabel}>Unlock Phrase</Text>
            <TextInput
              value={sentenceDraft}
              onChangeText={setSentenceDraft}
              onEndEditing={() => {
                if (sentenceDraft.trim().length > 0) {
                  setSetting('unlock_sentence', sentenceDraft.trim());
                  reload();
                }
              }}
              multiline
              placeholderTextColor={M3_COLORS.outline}
              style={styles.sentenceInput}
            />
            {hasAiKey ? (
              <View style={styles.row}>
                <TactileButton
                  label={poolLoading ? 'Generating...' : 'AI Pool (12)'}
                  variant="tonal"
                  icon="auto-awesome"
                  disabled={poolLoading}
                  onPress={() => void handleGeneratePool()}
                  style={styles.flexBtn}
                />
                {snapshot.settings.aiSentencePool.length > 0 ? (
                  <TactileButton
                    label={`Rotate (${snapshot.settings.aiSentencePool.length})`}
                    variant="outlined"
                    onPress={handleRotatePool}
                  />
                ) : null}
              </View>
            ) : null}
          </>
        ) : (
          <Text style={styles.cardSubtitle}>
            {snapshot.settings.frictionMode === 'hold_10s'
              ? 'Hold the unlock button for 10 seconds to borrow a 5-minute pass (locks again when your screen turns off).'
              : 'Hard Lock blocks temporary passes—only Return to Home is shown.'}
          </Text>
        )}
      </View>

      {/* In-App Short-Form Content Blocking */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Block In-App Shorts & Reels</Text>
        <Text style={styles.cardSubtitle}>
          Automatically bounce back from Reels or Shorts inside native apps
          even when the full app isn't blocked.
        </Text>
        {SHORT_FEED_TOGGLES.map((item) => {
          const enabled = shortPlatformSet.has(item.key);
          return (
            <View key={item.key} style={styles.itemRow}>
              <View style={styles.itemTextWrap}>
                <Text style={styles.rowTitle}>{item.label}</Text>
                <Text style={styles.pkgText}>{item.sub}</Text>
              </View>
              <Switch
                value={enabled}
                onValueChange={(val) => {
                  toggleShortPlatform(item.key, val);
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  reload();
                }}
                trackColor={{
                  false: M3_COLORS.surfaceContainerHighest,
                  true: M3_COLORS.primary,
                }}
                thumbColor={enabled ? M3_COLORS.onPrimary : M3_COLORS.outline}
                style={styles.switchControl}
              />
            </View>
          );
        })}
      </View>

      {/* Alternate Browsers */}
      <View style={styles.card}>
        <View style={styles.switchRow}>
          <View style={styles.switchTextWrap}>
            <Text style={styles.cardTitle}>Block Alternate Browsers</Text>
            <Text style={styles.cardSubtitle}>
              Pauses non-Chrome browsers during Focus Sessions and active
              Schedules.
            </Text>
          </View>
          <Switch
            value={snapshot.settings.blockUnmappedBrowsers}
            onValueChange={(val) => {
              setSetting('block_unmapped_browsers', val ? '1' : '0');
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              reload();
            }}
            trackColor={{
              false: M3_COLORS.surfaceContainerHighest,
              true: M3_COLORS.primary,
            }}
            thumbColor={
              snapshot.settings.blockUnmappedBrowsers
                ? M3_COLORS.onPrimary
                : M3_COLORS.outline
            }
            style={styles.switchControl}
          />
        </View>
      </View>

      {/* Optional BYOK AI Rule Assistant */}
      {hasAiKey ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>AI Rule Assistant</Text>
          <TextInput
            value={nlPrompt}
            onChangeText={setNlPrompt}
            placeholder='e.g. "Block short-form video and shopping apps"'
            placeholderTextColor={M3_COLORS.outline}
            style={styles.input}
          />
          <TactileButton
            label={nlLoading ? 'Mapping...' : 'Suggest Rules'}
            variant="tonal"
            icon="auto-awesome"
            disabled={nlLoading || !nlPrompt.trim()}
            onPress={() => void handleBuildRulesFromNl()}
          />
          {nlError ? <Text style={styles.errorText}>{nlError}</Text> : null}
          {proposedDiff ? (
            <View style={styles.diffBox}>
              <Text style={styles.diffRationale}>{proposedDiff.rationale}</Text>
              <Text style={styles.diffItems}>
                Apps:{' '}
                {proposedDiff.packagesToBlock
                  .map((p) => p.label)
                  .join(', ') || 'None'}
              </Text>
              <Text style={styles.diffItems}>
                URLs: {proposedDiff.urlPatternsToBlock.join(', ') || 'None'}
              </Text>
              <TactileButton
                label="Apply Suggested Rules"
                variant="filled"
                onPress={applyProposedDiff}
                haptic="none"
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Blocked URLs */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Blocked Websites & Paths</Text>
        <View style={styles.addRow}>
          <TextInput
            value={urlInput}
            onChangeText={setUrlInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="e.g. x.com or m.youtube.com/shorts"
            placeholderTextColor={M3_COLORS.outline}
            style={[styles.input, styles.flexInput]}
            onSubmitEditing={handleAddUrl}
          />
          <TactileButton
            label="Add"
            variant="filled"
            onPress={handleAddUrl}
            haptic="none"
          />
        </View>

        {snapshot.urls.map((item) => (
          <View key={item.pattern} style={styles.itemRow}>
            <View style={styles.itemTextWrap}>
              <Text
                style={styles.pkgText}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {item.pattern}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                removeBlockedUrl(item.pattern);
                reload();
              }}
              style={styles.deleteBtn}
              accessibilityRole="button"
            >
              <MaterialIcons
                name="delete-outline"
                size={20}
                color={M3_COLORS.error}
              />
            </Pressable>
            <Switch
              value={item.enabled}
              onValueChange={(val) => {
                upsertBlockedUrl(item.pattern, val);
                reload();
              }}
              trackColor={{
                false: M3_COLORS.surfaceContainerHighest,
                true: M3_COLORS.primary,
              }}
              thumbColor={
                item.enabled ? M3_COLORS.onPrimary : M3_COLORS.outline
              }
              style={styles.switchControl}
            />
          </View>
        ))}
      </View>

      {/* Installed Apps Header */}
      <View style={styles.appsSectionHeader}>
        <Text style={styles.cardTitle}>Apps & Daily Limits</Text>
        <Text style={styles.cardSubtitle}>
          Toggle the switch to always block, or tap Limit to set a 15m / 30m /
          60m daily budget.
        </Text>
        <TextInput
          value={appFilter}
          onChangeText={setAppFilter}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Search installed apps..."
          placeholderTextColor={M3_COLORS.outline}
          style={styles.input}
        />
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <FlatList
        data={mergedApps}
        keyExtractor={(item) => item.packageName}
        ListHeaderComponent={listHeader}
        renderItem={({ item }) => (
          <InstalledAppRow
            app={item}
            isBlocked={Boolean(blockedPackageMap.get(item.packageName))}
            limitMins={snapshot.settings.dailyLimits[item.packageName] ?? 0}
            usedMins={usageMinutes[item.packageName] ?? 0}
            onToggle={handleTogglePackage}
            onCycleLimit={handleCycleLimit}
          />
        )}
        contentContainerStyle={styles.listContainer}
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={5}
        removeClippedSubviews
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: M3_COLORS.background,
  },
  listContainer: {
    padding: 18,
    paddingBottom: 36,
  },
  headerContent: {
    gap: 14,
    marginBottom: 4,
  },
  screenTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 26,
    fontWeight: '700',
  },
  card: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 18,
    gap: 12,
  },
  appsSectionHeader: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderTopLeftRadius: M3_SHAPE.large,
    borderTopRightRadius: M3_SHAPE.large,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 12,
    gap: 10,
  },
  appRowCard: {
    backgroundColor: M3_COLORS.surfaceContainer,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: M3_COLORS.outlineVariant,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 58,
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
  segmentedBar: {
    flexDirection: 'row',
    borderRadius: M3_SHAPE.full,
    borderWidth: 1,
    borderColor: M3_COLORS.outline,
    overflow: 'hidden',
  },
  segment: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    backgroundColor: M3_COLORS.surface,
  },
  segmentSelected: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
  segmentText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  segmentTextSelected: {
    color: M3_COLORS.onSecondaryContainer,
  },
  fieldLabel: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  sentenceInput: {
    minHeight: 70,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    padding: 12,
    color: M3_COLORS.onSurface,
    fontSize: 13,
    lineHeight: 19,
    textAlignVertical: 'top',
  },
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  flexBtn: {
    flex: 1,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  switchTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  switchControl: {
    flexShrink: 0,
  },
  addRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  input: {
    minHeight: 48,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    color: M3_COLORS.onSurface,
    fontSize: 14,
    paddingHorizontal: 14,
  },
  flexInput: {
    flex: 1,
    minWidth: 0,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: M3_COLORS.outlineVariant,
    minHeight: 52,
  },
  itemTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 15,
    fontWeight: '500',
  },
  pkgText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
  },
  limitChip: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  limitChipActive: {
    backgroundColor: M3_COLORS.tertiaryContainer,
    borderColor: M3_COLORS.tertiary,
  },
  limitChipText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  limitChipTextActive: {
    color: M3_COLORS.onTertiaryContainer,
  },
  deleteBtn: {
    width: 44,
    height: 44,
    borderRadius: M3_SHAPE.full,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  diffBox: {
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    padding: 14,
    gap: 8,
  },
  diffRationale: {
    color: M3_COLORS.onSurface,
    fontSize: 13,
  },
  diffItems: {
    color: M3_COLORS.primary,
    fontSize: 12,
  },
  errorText: {
    color: M3_COLORS.error,
    fontSize: 12,
  },
});
