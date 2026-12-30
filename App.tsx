import React, { useCallback, useEffect, useState } from 'react';
import { AppState, StyleSheet } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DarkTheme, NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  getPermissionStatuses,
  isNativeBlockerAvailable,
} from './modules/guardian-blocker';
import { syncDatabaseToNative } from './src/db/database';
import { CleanInstagramScreen } from './src/screens/CleanInstagramScreen';
import { CleanYouTubeScreen } from './src/screens/CleanYouTubeScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { RulesScreen } from './src/screens/RulesScreen';
import { COLORS, MONO_FONT } from './src/theme/tokens';

const Tab = createBottomTabNavigator();

const SOBER_NAV_THEME = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: COLORS.bg,
    card: COLORS.bg,
    text: COLORS.text,
    border: COLORS.border,
    primary: COLORS.accent,
  },
};

function allGatesVerified(): boolean {
  if (!isNativeBlockerAvailable) return false;
  const s = getPermissionStatuses();
  return (
    s.accessibility &&
    s.overlay &&
    s.usageStats &&
    s.batteryUnrestricted
  );
}

export default function App() {
  const [gatesPassed, setGatesPassed] = useState<boolean>(() =>
    allGatesVerified()
  );

  const recheckGates = useCallback(() => {
    setGatesPassed(allGatesVerified());
  }, []);

  useEffect(() => {
    syncDatabaseToNative();
    recheckGates();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        recheckGates();
        syncDatabaseToNative();
      }
    });
    return () => sub.remove();
  }, [recheckGates]);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        {!gatesPassed ? (
          <OnboardingScreen onAllGatesVerified={() => setGatesPassed(true)} />
        ) : (
          <NavigationContainer theme={SOBER_NAV_THEME}>
            <Tab.Navigator
              screenOptions={{
                headerShown: false,
                animation: 'none',
                tabBarStyle: styles.tabBar,
                tabBarActiveTintColor: COLORS.accent,
                tabBarInactiveTintColor: COLORS.muted,
                tabBarLabelStyle: styles.tabLabel,
                tabBarIconStyle: { display: 'none' },
              }}
            >
              <Tab.Screen
                name="Dashboard"
                component={DashboardScreen}
                options={{ tabBarLabel: 'DASH' }}
              />
              <Tab.Screen
                name="Rules"
                component={RulesScreen}
                options={{ tabBarLabel: 'RULES' }}
              />
              <Tab.Screen
                name="CleanIG"
                component={CleanInstagramScreen}
                options={{ tabBarLabel: 'IG' }}
              />
              <Tab.Screen
                name="CleanYT"
                component={CleanYouTubeScreen}
                options={{ tabBarLabel: 'YT' }}
              />
            </Tab.Navigator>
          </NavigationContainer>
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  tabBar: {
    backgroundColor: COLORS.bg,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    height: 56,
    elevation: 0,
  },
  tabLabel: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1,
  },
});
