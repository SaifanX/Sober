import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import {
  FrictionMode,
  getInstalledApps,
  InstalledAppInfo,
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
  upsertBlockedPackage,
  upsertBlockedUrl,
} from '../db/database';
import { COLORS, MONO_FONT, RADIUS } from '../theme/tokens';

const SUGGESTED_PACKAGES: InstalledAppInfo[] = [
  { label: 'Instagram', packageName: 'com.instagram.android' },
  { label: 'YouTube', packageName: 'com.google.android.youtube' },
];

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
      void getInstalledApps().then((apps) => {
        setInstalledApps(apps);
      });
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

  const handleTogglePackage = (app: InstalledAppInfo, enabled: boolean) => {
    upsertBlockedPackage(app.packageName, app.label, enabled);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    reload();
  };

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
      // Non-fatal fallback keeps deterministic sentence intact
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

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.header}>RULES & ENFORCEMENT</Text>

        {/* Friction Mode Selector */}
        <View style={styles.card}>
          <Text style={styles.sectionEyebrow}>BLOCKING MODE</Text>
          <View style={styles.modeRow}>
            <Pressable
              onPress={() => handleSelectMode('friction')}
              style={[
                styles.modeOption,
                snapshot.settings.frictionMode === 'friction' &&
                  styles.modeOptionActive,
              ]}
            >
              <Text
                style={[
                  styles.modeTitle,
                  snapshot.settings.frictionMode === 'friction' &&
                    styles.modeTitleActive,
                ]}
              >
                FRICTION GATE
              </Text>
              <Text
                style={[
                  styles.modeSub,
                  snapshot.settings.frictionMode === 'friction' &&
                    styles.modeSubActive,
                ]}
              >
                20+ word exact type · 5m grace
              </Text>
            </Pressable>

            <Pressable
              onPress={() => handleSelectMode('hard_lock')}
              style={[
                styles.modeOption,
                snapshot.settings.frictionMode === 'hard_lock' &&
                  styles.modeOptionActive,
              ]}
            >
              <Text
                style={[
                  styles.modeTitle,
                  snapshot.settings.frictionMode === 'hard_lock' &&
                    styles.modeTitleActive,
                ]}
              >
                HARD LOCK
              </Text>
              <Text
                style={[
                  styles.modeSub,
                  snapshot.settings.frictionMode === 'hard_lock' &&
                    styles.modeSubActive,
                ]}
              >
                Return Home only · No unlock
              </Text>
            </Pressable>
          </View>

          <Text style={styles.fieldLabel}>UNLOCK SENTENCE</Text>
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
            placeholderTextColor={COLORS.muted}
            style={styles.sentenceInput}
          />

          {hasAiKey ? (
            <View style={styles.modeRow}>
              <TactileButton
                label={poolLoading ? 'GENERATING...' : 'AI POOL (12)'}
                variant="secondary"
                disabled={poolLoading}
                onPress={() => void handleGeneratePool()}
                style={styles.flexBtn}
              />
              {snapshot.settings.aiSentencePool.length > 0 ? (
                <TactileButton
                  label={`ROTATE (${snapshot.settings.aiSentencePool.length})`}
                  variant="gold"
                  onPress={handleRotatePool}
                  style={styles.flexBtn}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Anti-Bypass Unmapped Browsers */}
        <View style={styles.switchCard}>
          <View style={styles.switchTextWrap}>
            <Text style={styles.rowTitle}>Block Unmapped Browsers</Text>
            <Text style={styles.rowSub}>
              Blocks Firefox, Brave, Opera, Edge, Samsung Internet & DuckDuckGo
              during active Focus Sessions.
            </Text>
          </View>
          <Switch
            value={snapshot.settings.blockUnmappedBrowsers}
            onValueChange={(val) => {
              setSetting('block_unmapped_browsers', val ? '1' : '0');
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              reload();
            }}
            trackColor={{ false: '#1E293B', true: COLORS.accent }}
            thumbColor={
              snapshot.settings.blockUnmappedBrowsers
                ? COLORS.onAccent
                : COLORS.text
            }
            style={styles.switchControl}
          />
        </View>

        {/* Optional BYOK Natural-Language Rule Builder */}
        {hasAiKey ? (
          <View style={styles.card}>
            <Text style={styles.sectionEyebrow}>BYOK RULE BUILDER</Text>
            <TextInput
              value={nlPrompt}
              onChangeText={setNlPrompt}
              placeholder='e.g. "Block short-form video and shopping apps"'
              placeholderTextColor={COLORS.muted}
              style={styles.input}
            />
            <TactileButton
              label={nlLoading ? 'MAPPING...' : 'PROPOSE RULES'}
              variant="secondary"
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
                    .map((p) => p.packageName)
                    .join(', ') || 'None'}
                </Text>
                <Text style={styles.diffItems}>
                  URLs: {proposedDiff.urlPatternsToBlock.join(', ') || 'None'}
                </Text>
                <TactileButton
                  label="APPLY DIFF"
                  variant="primary"
                  onPress={applyProposedDiff}
                  haptic="none"
                />
              </View>
            ) : null}
          </View>
        ) : null}

        {/* URL Blacklist Manager */}
        <View style={styles.card}>
          <Text style={styles.sectionEyebrow}>BLOCKED URLS & PATHS</Text>
          <View style={styles.addRow}>
            <TextInput
              value={urlInput}
              onChangeText={setUrlInput}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="e.g. m.youtube.com/shorts"
              placeholderTextColor={COLORS.muted}
              style={[styles.input, styles.flexInput]}
              onSubmitEditing={handleAddUrl}
            />
            <TactileButton
              label="ADD"
              variant="primary"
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
                <Text style={styles.deleteText}>DEL</Text>
              </Pressable>
              <Switch
                value={item.enabled}
                onValueChange={(val) => {
                  upsertBlockedUrl(item.pattern, val);
                  reload();
                }}
                trackColor={{ false: '#1E293B', true: COLORS.accent }}
                thumbColor={item.enabled ? COLORS.onAccent : COLORS.text}
                style={styles.switchControl}
              />
            </View>
          ))}
        </View>

        {/* Installed App Picker */}
        <View style={styles.card}>
          <Text style={styles.sectionEyebrow}>INSTALLED APPS</Text>
          <TextInput
            value={appFilter}
            onChangeText={setAppFilter}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Filter by app name or package..."
            placeholderTextColor={COLORS.muted}
            style={styles.input}
          />

          {mergedApps.map((app) => {
            const isBlocked = Boolean(blockedPackageMap.get(app.packageName));
            return (
              <View key={app.packageName} style={styles.itemRow}>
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
                  onValueChange={(val) => handleTogglePackage(app, val)}
                  trackColor={{ false: '#1E293B', true: COLORS.accent }}
                  thumbColor={isBlocked ? COLORS.onAccent : COLORS.text}
                  style={styles.switchControl}
                />
              </View>
            );
          })}
        </View>
      </ScrollView>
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
    paddingBottom: 36,
    gap: 12,
  },
  header: {
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 1,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    padding: 16,
    gap: 10,
  },
  sectionEyebrow: {
    color: COLORS.muted,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  flexBtn: {
    flex: 1,
  },
  modeOption: {
    flex: 1,
    minHeight: 60,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    backgroundColor: COLORS.bg,
    padding: 10,
    justifyContent: 'center',
    gap: 2,
  },
  modeOptionActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  modeTitle: {
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
  },
  modeTitleActive: {
    color: COLORS.onAccent,
  },
  modeSub: {
    color: COLORS.muted,
    fontSize: 11,
  },
  modeSubActive: {
    color: COLORS.onAccent,
  },
  fieldLabel: {
    color: COLORS.muted,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 4,
  },
  sentenceInput: {
    minHeight: 72,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 12,
    padding: 10,
    textAlignVertical: 'top',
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
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 13,
    paddingHorizontal: 12,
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
    borderTopColor: COLORS.border,
    minHeight: 52,
  },
  itemTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '600',
  },
  rowSub: {
    color: COLORS.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  pkgText: {
    color: COLORS.muted,
    fontFamily: MONO_FONT,
    fontSize: 12,
  },
  deleteBtn: {
    minHeight: 48,
    minWidth: 48,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  deleteText: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  diffBox: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.gold,
    borderRadius: RADIUS,
    padding: 12,
    gap: 8,
  },
  diffRationale: {
    color: COLORS.text,
    fontSize: 12,
  },
  diffItems: {
    color: COLORS.gold,
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  errorText: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
});
