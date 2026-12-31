import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RouteProp, useFocusEffect, useRoute } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  FrictionMode,
  getAppUsageMinutesToday,
  getInstalledApps,
  getPermissionStatuses,
  getUnlocksToday,
  InstalledAppInfo,
  previewOverlay,
  ShortPlatformKey,
} from '../../modules/guardian-blocker';
import {
  buildRulesFromNaturalLanguage,
  generateDynamicFrictionPool,
  getStoredApiKey,
  ProposedRuleDiff,
} from '../ai/byokClient';
import { DailyLimitModal } from '../components/DailyLimitModal';
import { TactileButton } from '../components/TactileButton';
import { APP_GROUPS, appBelongsToGroup } from '../config/appGroups';
import {
  applySocialShieldPreset,
  bulkSetBlockedPackages,
  exportRulesBackupJson,
  getGuardianSnapshot,
  GuardianStateSnapshot,
  importRulesBackupJson,
  normalizePhrase,
  removeBlockedUrl,
  rotateSentenceFromPool,
  setAppDailyLimit,
  setSetting,
  toggleShortPlatform,
  upsertBlockedPackage,
  upsertBlockedUrl,
} from '../db/database';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

type RulesSubtab = 'apps' | 'feeds' | 'protection';
type AppListFilter = 'all' | 'blocked' | 'timed';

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
    sub: 'Covers the Reels tab button & bounces out of Reels',
  },
  {
    key: 'ig_explore',
    label: 'Instagram Explore',
    sub: 'Covers Explore tab & blocks Explore grid (keeps DM search)',
  },
  {
    key: 'yt_shorts',
    label: 'YouTube Shorts',
    sub: 'Covers Shorts tab & bounces out in app or browser',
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

const POPULAR_URL_SUGGESTIONS = [
  'x.com',
  'tiktok.com',
  'reddit.com',
  'facebook.com',
];

const CAP_OPTIONS = [
  { label: 'Unlimited', value: 0 },
  { label: '2 / day', value: 2 },
  { label: '3 / day', value: 3 },
  { label: '5 / day', value: 5 },
];

const InstalledAppRow = memo(function InstalledAppRow({
  app,
  isBlocked,
  limitMins,
  usedMins,
  onToggle,
  onOpenLimit,
}: {
  app: InstalledAppInfo;
  isBlocked: boolean;
  limitMins: number;
  usedMins: number;
  onToggle: (app: InstalledAppInfo, next: boolean) => void;
  onOpenLimit: (app: InstalledAppInfo) => void;
}) {
  const progressPct =
    limitMins > 0 ? Math.min(100, Math.round((usedMins / limitMins) * 100)) : 0;

  return (
    <View style={styles.appRowCard}>
      <View style={styles.appRowMain}>
        <View style={styles.itemTextWrap}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {app.label}
          </Text>
          <Text
            style={styles.pkgText}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {limitMins > 0
              ? `${usedMins}m / ${limitMins}m used today`
              : usedMins > 0
                ? `${usedMins}m today · ${app.packageName}`
                : app.packageName}
          </Text>
        </View>

        {!isBlocked ? (
          <Pressable
            onPress={() => onOpenLimit(app)}
            style={[styles.limitChip, limitMins > 0 && styles.limitChipActive]}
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

      {!isBlocked && limitMins > 0 ? (
        <View style={styles.usageTrack}>
          <View
            style={[
              styles.usageFill,
              {
                width: `${progressPct}%`,
                backgroundColor:
                  progressPct >= 100 ? M3_COLORS.error : M3_COLORS.tertiary,
              },
            ]}
          />
        </View>
      ) : null}
    </View>
  );
});

type RulesRouteParams = {
  initialSection?: RulesSubtab;
};

export function RulesScreen() {
  const route = useRoute<RouteProp<{ params: RulesRouteParams }, 'params'>>();
  const [activeTab, setActiveTab] = useState<RulesSubtab>('apps');
  const [appListFilter, setAppListFilter] = useState<AppListFilter>('all');

  const [snapshot, setSnapshot] = useState<GuardianStateSnapshot>(() =>
    getGuardianSnapshot()
  );
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>([]);
  const [usageMinutes, setUsageMinutes] = useState<Record<string, number>>({});
  const [hasUsageAccess, setHasUsageAccess] = useState(true);
  const [unlocksToday, setUnlocksToday] = useState(0);

  const [appFilter, setAppFilter] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [sentenceDraft, setSentenceDraft] = useState(
    snapshot.settings.unlockSentence
  );
  const [limitPickerApp, setLimitPickerApp] = useState<InstalledAppInfo | null>(
    null
  );

  const [hasAiKey, setHasAiKey] = useState(false);
  const [aiModalVisible, setAiModalVisible] = useState(false);
  const [nlPrompt, setNlPrompt] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlError, setNlError] = useState<string | null>(null);
  const [proposedDiff, setProposedDiff] = useState<ProposedRuleDiff | null>(
    null
  );
  const [poolLoading, setPoolLoading] = useState(false);

  const [importModalVisible, setImportModalVisible] = useState(false);
  const [importJsonDraft, setImportJsonDraft] = useState('');
  const [backupNotice, setBackupNotice] = useState<string | null>(null);

  useEffect(() => {
    const requested = route.params?.initialSection;
    if (requested) {
      setActiveTab(requested);
    }
  }, [route.params?.initialSection]);

  const reload = useCallback(() => {
    const next = getGuardianSnapshot();
    const perms = getPermissionStatuses();
    setSnapshot(next);
    setSentenceDraft(next.settings.unlockSentence);
    setHasUsageAccess(perms.usageStats);
    setUnlocksToday(getUnlocksToday());
    void getStoredApiKey().then((k) => setHasAiKey(Boolean(k)));
    void getInstalledApps().then(setInstalledApps);
    void getAppUsageMinutesToday().then(setUsageMinutes);
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload])
  );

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

  const allKnownApps = useMemo(() => {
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
    return Array.from(byPkg.values());
  }, [installedApps, snapshot.packages]);

  const groupSummaries = useMemo(() => {
    return APP_GROUPS.map((group) => {
      const matched = allKnownApps.filter((app) =>
        appBelongsToGroup(app, group)
      );
      const blockedCount = matched.filter((app) =>
        Boolean(blockedPackageMap.get(app.packageName))
      ).length;
      return { group, matched, blockedCount };
    }).filter((entry) => entry.matched.length > 0);
  }, [allKnownApps, blockedPackageMap]);

  const filteredApps = useMemo(() => {
    const q = appFilter.trim().toLowerCase();
    const list = allKnownApps.filter((app) => {
      const blocked = Boolean(blockedPackageMap.get(app.packageName));
      const limitMins = snapshot.settings.dailyLimits[app.packageName] ?? 0;

      if (appListFilter === 'blocked' && !blocked) return false;
      if (appListFilter === 'timed' && limitMins <= 0) return false;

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
    allKnownApps,
    blockedPackageMap,
    snapshot.settings.dailyLimits,
    usageMinutes,
    appFilter,
    appListFilter,
  ]);

  const handleTogglePackage = useCallback(
    (app: InstalledAppInfo, enabled: boolean) => {
      upsertBlockedPackage(app.packageName, app.label, enabled);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      reload();
    },
    [reload]
  );

  const handleSelectLimit = (app: InstalledAppInfo, nextMins: number) => {
    setAppDailyLimit(app.packageName, nextMins);
    reload();
  };

  const handleAddUrl = (overridePattern?: string) => {
    const raw = overridePattern ?? urlInput;
    if (upsertBlockedUrl(raw, true)) {
      if (!overridePattern) setUrlInput('');
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      reload();
    }
  };

  const handleSaveSentence = () => {
    const cleaned = normalizePhrase(sentenceDraft);
    setSentenceDraft(cleaned);
    setSetting('unlock_sentence', cleaned);
    reload();
  };

  const handleGeneratePool = async () => {
    setPoolLoading(true);
    try {
      await generateDynamicFrictionPool(snapshot.settings.focusLabel);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      reload();
    } catch {
      // Preserve existing phrase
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
        allKnownApps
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
    setAiModalVisible(false);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    reload();
  };

  const handleExportRules = async () => {
    const json = exportRulesBackupJson();
    await Share.share({
      title: 'Sober Rules Backup',
      message: json,
    });
  };

  const handleImportRules = () => {
    try {
      importRulesBackupJson(importJsonDraft);
      setImportJsonDraft('');
      setImportModalVisible(false);
      setBackupNotice('Rules restored cleanly.');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      reload();
    } catch {
      setBackupNotice('Invalid backup JSON. Check formatting and try again.');
    }
  };

  const igOrYtFullBlocked =
    Boolean(blockedPackageMap.get('com.instagram.android')) ||
    Boolean(blockedPackageMap.get('com.google.android.youtube'));

  const blockedCount = snapshot.packages.filter((p) => p.enabled).length;
  const timedCount = Object.keys(snapshot.settings.dailyLimits).length;
  const existingUrlSet = new Set(snapshot.urls.map((u) => u.pattern));

  const appsListHeader = (
    <View style={styles.appsHeaderBlock}>
      {/* App Groups Strip */}
      {groupSummaries.length > 0 ? (
        <View style={styles.groupsSection}>
          <Text style={styles.sectionEyebrow}>QUICK GROUPS</Text>
          <View style={styles.groupsWrap}>
            {groupSummaries.map(({ group, matched, blockedCount: count }) => {
              const allOn = count === matched.length;
              const partial = count > 0 && count < matched.length;
              return (
                <Pressable
                  key={group.id}
                  onPress={() => {
                    bulkSetBlockedPackages(matched, !allOn);
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    reload();
                  }}
                  style={[
                    styles.groupChip,
                    (allOn || partial) && styles.groupChipActive,
                  ]}
                >
                  <MaterialIcons
                    name={group.icon}
                    size={16}
                    color={
                      allOn || partial
                        ? M3_COLORS.onPrimaryContainer
                        : M3_COLORS.onSurfaceVariant
                    }
                  />
                  <Text
                    style={[
                      styles.groupChipText,
                      (allOn || partial) && styles.groupChipTextActive,
                    ]}
                  >
                    {group.label} · {count}/{matched.length}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* Search + All/Blocked/Timed Filters */}
      <View style={styles.searchCard}>
        <View style={styles.searchBox}>
          <MaterialIcons
            name="search"
            size={18}
            color={M3_COLORS.onSurfaceVariant}
          />
          <TextInput
            value={appFilter}
            onChangeText={setAppFilter}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Search apps or package names..."
            placeholderTextColor={M3_COLORS.outline}
            style={styles.searchInput}
          />
          {appFilter ? (
            <Pressable onPress={() => setAppFilter('')}>
              <MaterialIcons
                name="close"
                size={18}
                color={M3_COLORS.onSurfaceVariant}
              />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.filterRow}>
          {(
            [
              { key: 'all', label: `All (${allKnownApps.length})` },
              { key: 'blocked', label: `Blocked (${blockedCount})` },
              { key: 'timed', label: `Timed (${timedCount})` },
            ] as const
          ).map((f) => {
            const selected = appListFilter === f.key;
            return (
              <Pressable
                key={f.key}
                onPress={() => setAppListFilter(f.key)}
                style={[styles.filterChip, selected && styles.filterChipActive]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    selected && styles.filterChipTextActive,
                  ]}
                >
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Sticky Header + 3-Subtab Switcher */}
      <View style={styles.topHeader}>
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.screenTitle}>Blocklist</Text>
            <Text style={styles.headerSub}>
              {blockedCount} blocked · {timedCount} timed ·{' '}
              {snapshot.settings.blockedShortPlatforms.length} feeds
            </Text>
          </View>

          {hasAiKey ? (
            <Pressable
              onPress={() => setAiModalVisible(true)}
              style={styles.aiSuggestBtn}
            >
              <MaterialIcons
                name="auto-awesome"
                size={16}
                color={M3_COLORS.onPrimaryContainer}
              />
              <Text style={styles.aiSuggestText}>AI Map</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.subtabBar}>
          {(
            [
              { key: 'apps', label: 'Apps' },
              { key: 'feeds', label: 'Feeds & Web' },
              { key: 'protection', label: 'Lock & Backup' },
            ] as const
          ).map((t) => {
            const active = activeTab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setActiveTab(t.key)}
                style={[styles.subtabPill, active && styles.subtabPillActive]}
              >
                <Text
                  style={[
                    styles.subtabText,
                    active && styles.subtabTextActive,
                  ]}
                  numberOfLines={1}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {activeTab === 'apps' ? (
        <FlatList
          data={filteredApps}
          keyExtractor={(item) => item.packageName}
          ListHeaderComponent={appsListHeader}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <InstalledAppRow
              app={item}
              isBlocked={Boolean(blockedPackageMap.get(item.packageName))}
              limitMins={snapshot.settings.dailyLimits[item.packageName] ?? 0}
              usedMins={usageMinutes[item.packageName] ?? 0}
              onToggle={handleTogglePackage}
              onOpenLimit={setLimitPickerApp}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>
                No apps match this filter right now.
              </Text>
            </View>
          }
          contentContainerStyle={styles.listContainer}
          showsVerticalScrollIndicator={false}
          initialNumToRender={14}
          maxToRenderPerBatch={12}
          windowSize={5}
        />
      ) : null}

      {activeTab === 'feeds' ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.tabContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {igOrYtFullBlocked ? (
            <View style={styles.conflictBanner}>
              <View style={styles.conflictTextWrap}>
                <Text style={styles.conflictTitle}>
                  Instagram or YouTube is currently full-locked
                </Text>
                <Text style={styles.conflictBody}>
                  While full-app blocking is ON, the Reels & Shorts tab overlay
                  won&apos;t appear because the whole app is blocked. Switch to
                  Surgical Mode to keep DMs & Search open.
                </Text>
              </View>
              <TactileButton
                label="Switch to Surgical Mode"
                variant="tertiary"
                icon="filter-center-focus"
                onPress={() => {
                  applySocialShieldPreset('surgical');
                  void Haptics.notificationAsync(
                    Haptics.NotificationFeedbackType.Success
                  );
                  reload();
                }}
              />
            </View>
          ) : null}

          <View style={styles.card}>
            <Text style={styles.cardTitle}>In-App Reels, Explore & Shorts</Text>
            <Text style={styles.cardSubtitle}>
              Covers bottom-bar tab buttons with a touch-shield overlay and
              bounces back if triggered from the feed.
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
                      void Haptics.impactAsync(
                        Haptics.ImpactFeedbackStyle.Light
                      );
                      reload();
                    }}
                    trackColor={{
                      false: M3_COLORS.surfaceContainerHighest,
                      true: M3_COLORS.primary,
                    }}
                    thumbColor={
                      enabled ? M3_COLORS.onPrimary : M3_COLORS.outline
                    }
                    style={styles.switchControl}
                  />
                </View>
              );
            })}
          </View>

          <View style={styles.card}>
            <View style={styles.switchRow}>
              <View style={styles.switchTextWrap}>
                <Text style={styles.cardTitle}>Block Unmapped Browsers</Text>
                <Text style={styles.cardSubtitle}>
                  Locks unsupported browsers during Focus Sessions & Schedules.
                  Chrome, Firefox, Brave, Edge, Samsung Internet, Opera &
                  DuckDuckGo stay open with URL filtering.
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

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Websites & URL Paths</Text>
            <View style={styles.addRow}>
              <TextInput
                value={urlInput}
                onChangeText={setUrlInput}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="e.g. x.com or youtube.com/shorts"
                placeholderTextColor={M3_COLORS.outline}
                style={[styles.input, styles.flexInput]}
                onSubmitEditing={() => handleAddUrl()}
              />
              <TactileButton
                label="Add"
                variant="filled"
                onPress={() => handleAddUrl()}
                haptic="none"
              />
            </View>

            <View style={styles.quickUrlRow}>
              {POPULAR_URL_SUGGESTIONS.filter(
                (site) => !existingUrlSet.has(site)
              ).map((site) => (
                <Pressable
                  key={site}
                  onPress={() => handleAddUrl(site)}
                  style={styles.quickUrlChip}
                >
                  <Text style={styles.quickUrlText}>+ {site}</Text>
                </Pressable>
              ))}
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
        </ScrollView>
      ) : null}

      {activeTab === 'protection' ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.tabContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>Unlock Style</Text>
              <Pressable
                onPress={() => previewOverlay(snapshot.settings.frictionMode)}
                style={styles.previewPill}
              >
                <MaterialIcons
                  name="visibility"
                  size={14}
                  color={M3_COLORS.onSecondaryContainer}
                />
                <Text style={styles.previewPillText}>Preview</Text>
              </Pressable>
            </View>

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
                    onPress={() => {
                      setSetting('friction_mode', opt.key);
                      void Haptics.impactAsync(
                        Haptics.ImpactFeedbackStyle.Light
                      );
                      reload();
                    }}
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
                <Text style={styles.fieldLabel}>
                  Unlock Phrase (5s mindful breath before typing)
                </Text>
                <TextInput
                  value={sentenceDraft}
                  onChangeText={(txt) =>
                    setSentenceDraft(txt.replace(/\r?\n/g, ' '))
                  }
                  onEndEditing={handleSaveSentence}
                  blurOnSubmit
                  returnKeyType="done"
                  onSubmitEditing={handleSaveSentence}
                  placeholderTextColor={M3_COLORS.outline}
                  style={styles.sentenceInput}
                  multiline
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
                  ? 'Press & hold for 10 seconds to borrow 5 minutes (locks again on screen-off).'
                  : 'Hard Lock hides temporary bypasses completely—only Return to Home works.'}
              </Text>
            )}
          </View>

          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>Daily 5-Min Pass Cap</Text>
              <Text style={styles.headerSub}>{unlocksToday} used today</Text>
            </View>
            <Text style={styles.cardSubtitle}>
              Once you hit your daily limit, Sober switches automatically to Hard
              Lock for the rest of the day.
            </Text>
            <View style={styles.capRow}>
              {CAP_OPTIONS.map((cap) => {
                const active = snapshot.settings.dailyUnlockCap === cap.value;
                return (
                  <Pressable
                    key={cap.value}
                    onPress={() => {
                      setSetting('daily_unlock_cap', String(cap.value));
                      void Haptics.impactAsync(
                        Haptics.ImpactFeedbackStyle.Light
                      );
                      reload();
                    }}
                    style={[styles.capChip, active && styles.capChipActive]}
                  >
                    <Text
                      style={[
                        styles.capChipText,
                        active && styles.capChipTextActive,
                      ]}
                    >
                      {cap.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Backup & Restore</Text>
            <Text style={styles.cardSubtitle}>
              Save your apps, URLs, limits, and schedules as JSON before
              installing new APK builds.
            </Text>
            {backupNotice ? (
              <Text style={styles.backupNotice}>{backupNotice}</Text>
            ) : null}
            <View style={styles.row}>
              <TactileButton
                label="Export JSON"
                variant="tonal"
                icon="ios-share"
                onPress={() => void handleExportRules()}
                style={styles.flexBtn}
              />
              <TactileButton
                label="Import JSON"
                variant="outlined"
                icon="download"
                onPress={() => {
                  setBackupNotice(null);
                  setImportModalVisible(true);
                }}
                style={styles.flexBtn}
              />
            </View>
          </View>
        </ScrollView>
      ) : null}

      {/* Daily Time Budget Modal */}
      <DailyLimitModal
        visible={limitPickerApp !== null}
        app={limitPickerApp}
        currentLimit={
          limitPickerApp
            ? snapshot.settings.dailyLimits[limitPickerApp.packageName] ?? 0
            : 0
        }
        usedToday={
          limitPickerApp ? usageMinutes[limitPickerApp.packageName] ?? 0 : 0
        }
        hasUsageAccess={hasUsageAccess}
        onClose={() => setLimitPickerApp(null)}
        onSelectLimit={(mins) => {
          if (limitPickerApp) {
            handleSelectLimit(limitPickerApp, mins);
          }
        }}
      />

      {/* AI Rule Mapper Modal */}
      <Modal
        visible={aiModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAiModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardTitle}>AI Rule Mapper</Text>
            <TextInput
              value={nlPrompt}
              onChangeText={setNlPrompt}
              placeholder='e.g. "Block short-form video and shopping apps"'
              placeholderTextColor={M3_COLORS.outline}
              style={styles.input}
            />
            {nlError ? <Text style={styles.errorText}>{nlError}</Text> : null}
            {proposedDiff ? (
              <View style={styles.diffBox}>
                <Text style={styles.diffRationale}>
                  {proposedDiff.rationale}
                </Text>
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
            <View style={styles.row}>
              <TactileButton
                label="Close"
                variant="text"
                onPress={() => setAiModalVisible(false)}
                style={styles.flexBtn}
              />
              <TactileButton
                label={nlLoading ? 'Mapping...' : 'Suggest'}
                variant="tonal"
                icon="auto-awesome"
                disabled={nlLoading || !nlPrompt.trim()}
                onPress={() => void handleBuildRulesFromNl()}
                style={styles.flexBtn}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* JSON Backup Import Modal */}
      <Modal
        visible={importModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setImportModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardTitle}>Paste Sober Backup JSON</Text>
            <TextInput
              value={importJsonDraft}
              onChangeText={setImportJsonDraft}
              multiline
              placeholder='{"version": 1, "packages": [...]}'
              placeholderTextColor={M3_COLORS.outline}
              style={styles.importInput}
            />
            <View style={styles.row}>
              <TactileButton
                label="Cancel"
                variant="outlined"
                onPress={() => setImportModalVisible(false)}
                style={styles.flexBtn}
              />
              <TactileButton
                label="Restore"
                variant="filled"
                onPress={handleImportRules}
                haptic="none"
                style={styles.flexBtn}
              />
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: M3_COLORS.background,
  },
  topHeader: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 12,
    backgroundColor: M3_COLORS.background,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  screenTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  headerSub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  aiSuggestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: M3_COLORS.primaryContainer,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: M3_SHAPE.full,
  },
  aiSuggestText: {
    color: M3_COLORS.onPrimaryContainer,
    fontSize: 12,
    fontWeight: '700',
  },
  subtabBar: {
    flexDirection: 'row',
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.full,
    padding: 4,
    gap: 4,
  },
  subtabPill: {
    flex: 1,
    minHeight: 38,
    borderRadius: M3_SHAPE.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  subtabPillActive: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
  subtabText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  subtabTextActive: {
    color: M3_COLORS.onSecondaryContainer,
    fontWeight: '700',
  },
  scroll: {
    flex: 1,
  },
  tabContent: {
    paddingHorizontal: 18,
    paddingBottom: 36,
    gap: 14,
  },
  listContainer: {
    paddingHorizontal: 18,
    paddingBottom: 36,
  },
  appsHeaderBlock: {
    gap: 12,
    marginBottom: 10,
  },
  groupsSection: {
    gap: 8,
  },
  sectionEyebrow: {
    color: M3_COLORS.outline,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginLeft: 2,
  },
  groupsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  groupChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: M3_COLORS.surfaceContainer,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: M3_SHAPE.full,
  },
  groupChipActive: {
    backgroundColor: M3_COLORS.primaryContainer,
  },
  groupChipText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  groupChipTextActive: {
    color: M3_COLORS.onPrimaryContainer,
  },
  searchCard: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 12,
    gap: 10,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  searchInput: {
    flex: 1,
    color: M3_COLORS.onSurface,
    fontSize: 14,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterChip: {
    flex: 1,
    minHeight: 34,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
  filterChipText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  filterChipTextActive: {
    color: M3_COLORS.onSecondaryContainer,
  },
  appRowCard: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.medium,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 8,
    gap: 8,
  },
  appRowMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 42,
  },
  usageTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: M3_COLORS.surface,
    overflow: 'hidden',
  },
  usageFill: {
    height: 4,
    borderRadius: 2,
  },
  emptyBox: {
    padding: 28,
    alignItems: 'center',
  },
  emptyText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
  },
  conflictBanner: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    borderRadius: M3_SHAPE.large,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: M3_COLORS.tertiary,
  },
  conflictTextWrap: {
    gap: 4,
  },
  conflictTitle: {
    color: M3_COLORS.tertiary,
    fontSize: 15,
    fontWeight: '700',
  },
  conflictBody: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 18,
  },
  card: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 18,
    gap: 12,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  previewPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: M3_COLORS.secondaryContainer,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: M3_SHAPE.full,
  },
  previewPillText: {
    color: M3_COLORS.onSecondaryContainer,
    fontSize: 12,
    fontWeight: '700',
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
    minHeight: 42,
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
  capRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  capChip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
    justifyContent: 'center',
    alignItems: 'center',
  },
  capChipActive: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
  capChipText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  capChipTextActive: {
    color: M3_COLORS.onSecondaryContainer,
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
  quickUrlRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickUrlChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
  },
  quickUrlText: {
    color: M3_COLORS.primary,
    fontSize: 12,
    fontWeight: '600',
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
  backupNotice: {
    color: M3_COLORS.primary,
    fontSize: 12,
    fontWeight: '600',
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
    gap: 12,
  },
  importInput: {
    minHeight: 140,
    maxHeight: 240,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    padding: 12,
    color: M3_COLORS.onSurface,
    fontSize: 12,
    textAlignVertical: 'top',
  },
});
