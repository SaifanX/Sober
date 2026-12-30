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
    sub: 'Blocks Reels inside native Instagram while keeping DMs open',
  },
  {
    key: 'ig_explore',
    label: 'Instagram Explore',
    sub: 'Blocks Explore & search feed inside native Instagram',
  },
  {
    key: 'yt_shorts',
    label: 'YouTube Shorts',
    sub: 'Blocks Shorts player inside native YouTube & browsers',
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

const InstalledAppRow = memo(function InstalledAppRow({
  app,
  isBlocked,
  onToggle,
}: {
  app: InstalledAppInfo;
  isBlocked: boolean;
  onToggle: (app: InstalledAppInfo, next: boolean) => void;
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
          {app.packageName}
        </Text>
      </View>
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
      const aSuggested = SUGGESTED_PACKAGES.some(
        (s) => s.packageName === a.packageName
      )
        ? 1
        : 0;
      const bSuggested = SUGGESTED_PACKAGES.some(
        (s) => s.packageName === b.packageName
      )
        ? 1
        : 0;
      if (aSuggested !== bSuggested) return bSuggested - aSuggested;
      return a.label.localeCompare(b.label);
    });
    return list;
  }, [installedApps, snapshot.packages, blockedPackageMap, appFilter]);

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
      // Keep existing deterministic phrase intact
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
      <Text style={styles.screenTitle}>Blocking Rules</Text>

      {/* M3 Segmented Lock Mode */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Lock Style</Text>
        <View style={styles.segmentedBar}>
          <Pressable
            onPress={() => handleSelectMode('friction')}
            style={[
              styles.segment,
              snapshot.settings.frictionMode === 'friction' &&
                styles.segmentSelected,
            ]}
          >
            {snapshot.settings.frictionMode === 'friction' ? (
              <MaterialIcons
                name="check"
                size={16}
                color={M3_COLORS.onSecondaryContainer}
              />
            ) : null}
            <Text
              style={[
                styles.segmentText,
                snapshot.settings.frictionMode === 'friction' &&
                  styles.segmentTextSelected,
              ]}
            >
              Friction Gate
            </Text>
          </Pressable>

          <Pressable
            onPress={() => handleSelectMode('hard_lock')}
            style={[
              styles.segment,
              snapshot.settings.frictionMode === 'hard_lock' &&
                styles.segmentSelected,
            ]}
          >
            {snapshot.settings.frictionMode === 'hard_lock' ? (
              <MaterialIcons
                name="check"
                size={16}
                color={M3_COLORS.onSecondaryContainer}
              />
            ) : null}
            <Text
              style={[
                styles.segmentText,
                snapshot.settings.frictionMode === 'hard_lock' &&
                  styles.segmentTextSelected,
              ]}
            >
              Hard Lock
            </Text>
          </Pressable>
        </View>

        <Text style={styles.fieldLabel}>Unlock Phrase (Friction Gate)</Text>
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
              label={poolLoading ? 'Generating...' : 'Generate AI Pool (12)'}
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
      </View>

      {/* In-App Short-Form Content Blocking (Zero full-app lockout needed) */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Block In-App Shorts & Reels</Text>
        <Text style={styles.cardSubtitle}>
          Automatically press back when short-form feeds open inside native
          apps—even if the main app isn't blocked.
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

      {/* Unmapped Browsers */}
      <View style={styles.card}>
        <View style={styles.switchRow}>
          <View style={styles.switchTextWrap}>
            <Text style={styles.cardTitle}>Block Alternate Browsers</Text>
            <Text style={styles.cardSubtitle}>
              Pauses non-Chrome browsers discovered on your device during active
              focus sessions.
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
          <Text style={styles.cardSubtitle}>
            Describe what you want blocked and review matched apps before
            applying.
          </Text>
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
        <Text style={styles.cardTitle}>Blocked URLs & Paths</Text>
        <View style={styles.addRow}>
          <TextInput
            value={urlInput}
            onChangeText={setUrlInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="e.g. m.youtube.com/shorts"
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
        <Text style={styles.cardTitle}>Installed Apps</Text>
        <TextInput
          value={appFilter}
          onChangeText={setAppFilter}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Search apps or package names..."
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
            onToggle={handleTogglePackage}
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
    marginBottom: 8,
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
    gap: 12,
  },
  appRowCard: {
    backgroundColor: M3_COLORS.surfaceContainer,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: M3_COLORS.outlineVariant,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: M3_COLORS.surface,
  },
  segmentSelected: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
  segmentText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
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
    minHeight: 74,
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
