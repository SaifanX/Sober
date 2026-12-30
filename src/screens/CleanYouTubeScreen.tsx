import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { MaterialIcons } from '@expo/vector-icons';
import {
  WebView,
  WebViewMessageEvent,
  WebViewNavigation,
} from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import * as Haptics from 'expo-haptics';
import {
  checkPurposeAlignment,
  getStoredApiKey,
  repairSanitizerSelectors,
} from '../ai/byokClient';
import {
  buildYouTubeSanitizerScript,
  CLEAN_YOUTUBE_START_URL,
  YOUTUBE_BLOCKED_PATH_REGEX,
} from '../config/webSelectors';
import { getGuardianSnapshot } from '../db/database';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

export function CleanYouTubeScreen() {
  const webViewRef = useRef<WebView<{}>>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [hasAiKey, setHasAiKey] = useState(false);
  const [purpose, setPurpose] = useState('');
  const [extraCss, setExtraCss] = useState<string | undefined>(() =>
    getGuardianSnapshot().settings.aiSelectorOverrides.youtubeHideCss
  );
  const [repairing, setRepairing] = useState(false);
  const lastCheckedRef = useRef<string>('');

  useFocusEffect(
    useCallback(() => {
      setExtraCss(
        getGuardianSnapshot().settings.aiSelectorOverrides.youtubeHideCss
      );
      void getStoredApiKey().then((k) => setHasAiKey(Boolean(k)));
    }, [])
  );

  const injectedBeforeLoad = useMemo(
    () => buildYouTubeSanitizerScript(extraCss),
    [extraCss]
  );

  const resetToHome = useCallback(() => {
    webViewRef.current?.injectJavaScript(
      `window.location.replace(${JSON.stringify(CLEAN_YOUTUBE_START_URL)}); true;`
    );
  }, []);

  const handleShouldStartLoad = useCallback(
    (request: ShouldStartLoadRequest): boolean => {
      try {
        const parsed = new URL(request.url);
        if (
          parsed.hostname.endsWith('youtube.com') &&
          YOUTUBE_BLOCKED_PATH_REGEX.test(parsed.pathname)
        ) {
          setNotice('Blocked YouTube Shorts');
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          resetToHome();
          return false;
        }
      } catch {
        // Ignore non-http URLs
      }
      return true;
    },
    [resetToHome]
  );

  const handleMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      try {
        const msg = JSON.parse(event.nativeEvent.data) as {
          type?: string;
          path?: string;
          href?: string;
          title?: string;
          skeleton?: string;
        };

        if (msg.type === 'blocked_route') {
          setNotice(`Blocked ${msg.path || '/shorts'}`);
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          return;
        }

        if (msg.type === 'structure_dump' && msg.skeleton) {
          setRepairing(true);
          try {
            const newCss = await repairSanitizerSelectors(
              'youtube',
              msg.skeleton
            );
            setExtraCss(newCss);
            setNotice('Sanitizer filters updated.');
            webViewRef.current?.reload();
          } catch (err) {
            setNotice(err instanceof Error ? err.message : 'Repair failed.');
          } finally {
            setRepairing(false);
          }
          return;
        }

        if (
          msg.type === 'route_change' &&
          hasAiKey &&
          purpose.trim().length > 2 &&
          msg.href
        ) {
          const parsed = new URL(msg.href);
          const isWatchOrSearch =
            parsed.pathname.startsWith('/watch') ||
            parsed.pathname.startsWith('/results');
          if (!isWatchOrSearch) return;

          const observed = `${parsed.pathname}${parsed.search} | ${msg.title || ''}`;
          if (lastCheckedRef.current === observed) return;
          lastCheckedRef.current = observed;

          const verdict = await checkPurposeAlignment(purpose.trim(), observed);
          if (!verdict.aligned) {
            setNotice(`Drift Guard: ${verdict.reason}`);
            void Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Warning
            );
            resetToHome();
          }
        }
      } catch {
        // Ignore parse/URL errors
      }
    },
    [hasAiKey, purpose, resetToHome]
  );

  const triggerRepair = () => {
    setNotice('Scanning page layout...');
    webViewRef.current?.injectJavaScript(
      'if (window.__soberDumpStructure) window.__soberDumpStructure(); true;'
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => webViewRef.current?.goBack()}
          disabled={!canGoBack}
          style={[styles.iconBtn, !canGoBack && styles.disabled]}
          accessibilityRole="button"
        >
          <MaterialIcons
            name="arrow-back"
            size={22}
            color={M3_COLORS.onSurface}
          />
        </Pressable>

        <Text style={styles.title} numberOfLines={1}>
          Clean YouTube
        </Text>

        <View style={styles.rightActions}>
          {hasAiKey ? (
            <Pressable
              onPress={triggerRepair}
              disabled={repairing}
              style={styles.iconBtn}
              accessibilityRole="button"
            >
              <MaterialIcons
                name="auto-fix-high"
                size={20}
                color={M3_COLORS.primary}
              />
            </Pressable>
          ) : null}
          <Pressable
            onPress={resetToHome}
            style={styles.pillBtn}
            accessibilityRole="button"
          >
            <Text style={styles.pillBtnText}>Search</Text>
          </Pressable>
        </View>
      </View>

      {hasAiKey ? (
        <View style={styles.purposeBar}>
          <MaterialIcons
            name="track-changes"
            size={18}
            color={M3_COLORS.primary}
          />
          <TextInput
            value={purpose}
            onChangeText={setPurpose}
            placeholder="Optional mission (e.g. Kotlin tutorial)"
            placeholderTextColor={M3_COLORS.outline}
            style={styles.purposeInput}
          />
        </View>
      ) : null}

      {notice ? (
        <View style={styles.snackbar}>
          <Text style={styles.snackbarText} numberOfLines={2}>
            {notice}
          </Text>
          <Pressable onPress={() => setNotice(null)}>
            <Text style={styles.dismissText}>Dismiss</Text>
          </Pressable>
        </View>
      ) : null}

      <WebView<{}>
        ref={webViewRef}
        source={{ uri: CLEAN_YOUTUBE_START_URL }}
        style={styles.webview}
        injectedJavaScriptBeforeContentLoaded={injectedBeforeLoad}
        onShouldStartLoadWithRequest={handleShouldStartLoad}
        onNavigationStateChange={(navState: WebViewNavigation) =>
          setCanGoBack(navState.canGoBack)
        }
        onMessage={(e: WebViewMessageEvent) => void handleMessage(e)}
        javaScriptEnabled
        domStorageEnabled
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        allowsBackForwardNavigationGestures
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: M3_COLORS.surface,
  },
  topBar: {
    height: 56,
    backgroundColor: M3_COLORS.surface,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    gap: 6,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: M3_SHAPE.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.35,
  },
  title: {
    flex: 1,
    color: M3_COLORS.onSurface,
    fontSize: 18,
    fontWeight: '600',
  },
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pillBtn: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.secondaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillBtnText: {
    color: M3_COLORS.onSecondaryContainer,
    fontSize: 13,
    fontWeight: '600',
  },
  purposeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: M3_COLORS.surfaceContainer,
    marginHorizontal: 12,
    marginBottom: 8,
    borderRadius: M3_SHAPE.full,
    paddingHorizontal: 14,
    minHeight: 42,
    gap: 8,
  },
  purposeInput: {
    flex: 1,
    color: M3_COLORS.onSurface,
    fontSize: 13,
    paddingVertical: 6,
  },
  snackbar: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    marginHorizontal: 12,
    marginBottom: 8,
    borderRadius: M3_SHAPE.small,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  snackbarText: {
    color: M3_COLORS.onSurface,
    fontSize: 13,
    flex: 1,
  },
  dismissText: {
    color: M3_COLORS.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  webview: {
    flex: 1,
    backgroundColor: M3_COLORS.background,
  },
});
