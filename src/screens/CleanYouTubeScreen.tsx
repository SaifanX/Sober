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
import { COLORS, MONO_FONT, RADIUS } from '../theme/tokens';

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
          setNotice(`Intercepted SPA route ${msg.path || '/shorts'}`);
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
            setNotice('Sanitizer CSS updated from structural scan.');
            webViewRef.current?.reload();
          } catch (err) {
            setNotice(
              err instanceof Error ? err.message : 'Repair failed.'
            );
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
    setNotice('Scanning DOM skeleton...');
    webViewRef.current?.injectJavaScript(
      'if (window.__soberDumpStructure) window.__soberDumpStructure(); true;'
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      {/* Minimal 48dp dark top bar */}
      <View style={styles.topBar}>
        <Pressable
          onPress={() => webViewRef.current?.goBack()}
          disabled={!canGoBack}
          style={[styles.barBtn, !canGoBack && styles.barBtnDisabled]}
          accessibilityRole="button"
        >
          <Text style={styles.barBtnText}>BACK</Text>
        </Pressable>

        <Text style={styles.title} numberOfLines={1}>
          SOBER // CLEAN YT
        </Text>

        <View style={styles.rightActions}>
          {hasAiKey ? (
            <Pressable
              onPress={triggerRepair}
              disabled={repairing}
              style={styles.barBtn}
              accessibilityRole="button"
            >
              <Text style={styles.goldText}>
                {repairing ? '...' : 'REPAIR'}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={resetToHome}
            style={styles.barBtn}
            accessibilityRole="button"
          >
            <Text style={styles.accentText}>SEARCH</Text>
          </Pressable>
        </View>
      </View>

      {hasAiKey ? (
        <View style={styles.purposeBar}>
          <Text style={styles.purposeTag}>INTENT</Text>
          <TextInput
            value={purpose}
            onChangeText={setPurpose}
            placeholder="Optional: what are you here to watch?"
            placeholderTextColor={COLORS.muted}
            style={styles.purposeInput}
          />
        </View>
      ) : null}

      {notice ? (
        <View style={styles.noticeBar}>
          <Text style={styles.noticeText} numberOfLines={2}>
            {notice}
          </Text>
          <Pressable onPress={() => setNotice(null)}>
            <Text style={styles.dismissText}>OK</Text>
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
    backgroundColor: COLORS.bg,
  },
  topBar: {
    height: 48,
    backgroundColor: COLORS.bg,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  barBtn: {
    minWidth: 48,
    height: 48,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  barBtnDisabled: {
    opacity: 0.35,
  },
  barBtnText: {
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  accentText: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  goldText: {
    color: COLORS.gold,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  title: {
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.8,
    flex: 1,
    textAlign: 'center',
  },
  purposeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    paddingHorizontal: 12,
    minHeight: 44,
    gap: 8,
  },
  purposeTag: {
    color: COLORS.gold,
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  purposeInput: {
    flex: 1,
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 12,
    paddingVertical: 6,
  },
  noticeBar: {
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.accent,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  noticeText: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 11,
    flex: 1,
  },
  dismissText: {
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    borderRadius: RADIUS,
    paddingHorizontal: 6,
  },
  webview: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
});
