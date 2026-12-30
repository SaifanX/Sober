import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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
  getStoredApiKey,
  repairSanitizerSelectors,
} from '../ai/byokClient';
import {
  buildInstagramSanitizerScript,
  CLEAN_INSTAGRAM_START_URL,
  INSTAGRAM_BLOCKED_PATH_REGEX,
} from '../config/webSelectors';
import { getGuardianSnapshot } from '../db/database';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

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
          setNotice(`Blocked ${parsed.pathname} and returned to Inbox`);
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          redirectToInbox();
          return false;
        }
      } catch {
        // Ignore malformed non-http URLs
      }
      return true;
    },
    [redirectToInbox]
  );

  const handleMessage = useCallback(async (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        path?: string;
        skeleton?: string;
      };
      if (msg.type === 'blocked_route') {
        setNotice(`Blocked ${msg.path || '/reels'}`);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } else if (msg.type === 'structure_dump' && msg.skeleton) {
        setRepairing(true);
        try {
          const newCss = await repairSanitizerSelectors(
            'instagram',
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
      }
    } catch {
      // Ignore non-JSON messages
    }
  }, []);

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
          Clean Instagram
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
            onPress={redirectToInbox}
            style={styles.pillBtn}
            accessibilityRole="button"
          >
            <Text style={styles.pillBtnText}>Inbox</Text>
          </Pressable>
        </View>
      </View>

      {notice ? (
        <View style={styles.snackbar}>
          <Text style={styles.snackbarText} numberOfLines={1}>
            {notice}
          </Text>
          <Pressable onPress={() => setNotice(null)}>
            <Text style={styles.dismissText}>Dismiss</Text>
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
