import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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
  getStoredApiKey,
  repairSanitizerSelectors,
} from '../ai/byokClient';
import {
  buildInstagramSanitizerScript,
  CLEAN_INSTAGRAM_START_URL,
  INSTAGRAM_BLOCKED_PATH_REGEX,
} from '../config/webSelectors';
import { getGuardianSnapshot } from '../db/database';
import { COLORS, MONO_FONT, RADIUS } from '../theme/tokens';

export function CleanInstagramScreen() {
  const webViewRef = useRef<WebView<{}>>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [hasAiKey, setHasAiKey] = useState(false);
  const [extraCss, setExtraCss] = useState<string | undefined>(() =>
    getGuardianSnapshot().settings.aiSelectorOverrides.instagramHideCss
  );
  const [repairing, setRepairing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setExtraCss(
        getGuardianSnapshot().settings.aiSelectorOverrides.instagramHideCss
      );
      void getStoredApiKey().then((k) => setHasAiKey(Boolean(k)));
    }, [])
  );

  const injectedBeforeLoad = useMemo(
    () => buildInstagramSanitizerScript(extraCss),
    [extraCss]
  );

  const redirectToInbox = useCallback(() => {
    webViewRef.current?.injectJavaScript(
      `window.location.replace(${JSON.stringify(CLEAN_INSTAGRAM_START_URL)}); true;`
    );
  }, []);

  const handleShouldStartLoad = useCallback(
    (request: ShouldStartLoadRequest): boolean => {
      try {
        const parsed = new URL(request.url);
        if (
          parsed.hostname.endsWith('instagram.com') &&
          INSTAGRAM_BLOCKED_PATH_REGEX.test(parsed.pathname)
        ) {
          setNotice(`Blocked ${parsed.pathname} -> redirected to Inbox`);
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          redirectToInbox();
          return false;
        }
      } catch {
        // Ignore malformed non-http URLs (e.g. about:blank)
      }
      return true;
    },
    [redirectToInbox]
  );

  const handleMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      try {
        const msg = JSON.parse(event.nativeEvent.data) as {
          type?: string;
          path?: string;
          skeleton?: string;
        };
        if (msg.type === 'blocked_route') {
          setNotice(`Intercepted SPA route ${msg.path || ''}`);
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        } else if (msg.type === 'structure_dump' && msg.skeleton) {
          setRepairing(true);
          try {
            const newCss = await repairSanitizerSelectors(
              'instagram',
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
        }
      } catch {
        // Ignore non-JSON messages
      }
    },
    []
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
          SOBER // CLEAN IG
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
            onPress={redirectToInbox}
            style={styles.barBtn}
            accessibilityRole="button"
          >
            <Text style={styles.accentText}>INBOX</Text>
          </Pressable>
        </View>
      </View>

      {notice ? (
        <View style={styles.noticeBar}>
          <Text style={styles.noticeText} numberOfLines={1}>
            {notice}
          </Text>
          <Pressable onPress={() => setNotice(null)}>
            <Text style={styles.dismissText}>OK</Text>
          </Pressable>
        </View>
      ) : null}

      <WebView<{}>
        ref={webViewRef}
        source={{ uri: CLEAN_INSTAGRAM_START_URL }}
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
