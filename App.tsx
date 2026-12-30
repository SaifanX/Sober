import React, { useEffect, useState } from 'react';
import { AppState, Modal, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DarkTheme, NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { MaterialIcons } from '@expo/vector-icons';
import {
  getPermissionStatuses,
  isNativeBlockerAvailable,
} from './modules/guardian-blocker';
import {
  getGuardianSnapshot,
  pullQuickTileFocusState,
  setSetting,
  syncDatabaseToNative,
} from './src/db/database';
import { CleanInstagramScreen } from './src/screens/CleanInstagramScreen';
import { CleanYouTubeScreen } from './src/screens/CleanYouTubeScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { RulesScreen } from './src/screens/RulesScreen';
import { M3_COLORS, M3_SHAPE } from './src/theme/tokens';

const Tab = createBottomTabNavigator();

const SOBER_M3_NAV_THEME = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: M3_COLORS.background,
    card: M3_COLORS.surfaceContainerLow,
    text: M3_COLORS.onSurface,
    border: 'transparent',
    primary: M3_COLORS.primary,
  },
};

function hasCoreShieldPermissions(): boolean {
  if (!isNativeBlockerAvailable) return false;
  const s = getPermissionStatuses();
  return s.accessibility && s.overlay;
}

function M3TabIcon({
  name,
  focused,
  color,
}: {
  name: keyof typeof MaterialIcons.glyphMap;
  focused: boolean;
  color: string;
}) {
  return (
    <View style={[styles.navPill, focused && styles.navPillActive]}>
      <MaterialIcons name={name} size={22} color={color} />
    </View>
  );
}

export default function App() {
  const [showPermissionsModal, setShowPermissionsModal] = useState<boolean>(() => {
    const snap = getGuardianSnapshot();
    return !snap.settings.onboardingSeen && !hasCoreShieldPermissions();
  });

  useEffect(() => {
    pullQuickTileFocusState();
    syncDatabaseToNative();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        pullQuickTileFocusState();
        syncDatabaseToNative();
      }
    });
    return () => sub.remove();
  }, []);

  const closePermissionsModal = () => {
    setSetting('onboarding_seen', '1');
    setShowPermissionsModal(false);
  };

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <NavigationContainer theme={SOBER_M3_NAV_THEME}>
          <Tab.Navigator
            screenOptions={{
              headerShown: false,
              animation: 'none',
              tabBarStyle: styles.tabBar,
              tabBarActiveTintColor: M3_COLORS.onSecondaryContainer,
              tabBarInactiveTintColor: M3_COLORS.onSurfaceVariant,
              tabBarLabelStyle: styles.tabLabel,
            }}
          >
            <Tab.Screen
              name="Dashboard"
              options={{
                tabBarLabel: 'Home',
                tabBarIcon: ({ focused, color }) => (
                  <M3TabIcon name="shield" focused={focused} color={color} />
                ),
              }}
            >
              {() => (
                <DashboardScreen
                  onOpenPermissions={() => setShowPermissionsModal(true)}
                />
              )}
            </Tab.Screen>
            <Tab.Screen
              name="Rules"
              component={RulesScreen}
              options={{
                tabBarLabel: 'Rules',
                tabBarIcon: ({ focused, color }) => (
                  <M3TabIcon name="tune" focused={focused} color={color} />
                ),
              }}
            />
            <Tab.Screen
              name="CleanIG"
              component={CleanInstagramScreen}
              options={{
                tabBarLabel: 'Clean IG',
                tabBarIcon: ({ focused, color }) => (
                  <M3TabIcon
                    name="chat-bubble-outline"
                    focused={focused}
                    color={color}
                  />
                ),
              }}
            />
            <Tab.Screen
              name="CleanYT"
              component={CleanYouTubeScreen}
              options={{
                tabBarLabel: 'Clean YT',
                tabBarIcon: ({ focused, color }) => (
                  <M3TabIcon
                    name="play-circle-outline"
                    focused={focused}
                    color={color}
                  />
                ),
              }}
            />
          </Tab.Navigator>
        </NavigationContainer>

        <Modal
          visible={showPermissionsModal}
          animationType="slide"
          onRequestClose={closePermissionsModal}
        >
          <OnboardingScreen onDone={closePermissionsModal} />
        </Modal>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: M3_COLORS.background,
  },
  tabBar: {
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderTopWidth: 0,
    height: 76,
    paddingTop: 8,
    paddingBottom: 10,
    elevation: 0,
  },
  tabLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
  navPill: {
    width: 60,
    height: 32,
    borderRadius: M3_SHAPE.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navPillActive: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
});
