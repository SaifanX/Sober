import React from 'react';
import {
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { M3_COLORS, M3_SHAPE, SANS_FONT } from '../theme/tokens';

const PRESS_EASING = Easing.bezier(0.23, 1, 0.32, 1);

export type M3ButtonVariant =
  | 'filled'
  | 'tonal'
  | 'outlined'
  | 'tertiary'
  | 'text';

interface TactileButtonProps {
  label: string;
  onPress: () => void;
  variant?: M3ButtonVariant;
  icon?: keyof typeof MaterialIcons.glyphMap;
  disabled?: boolean;
  haptic?: 'light' | 'medium' | 'success' | 'none';
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function TactileButton({
  label,
  onPress,
  variant = 'tonal',
  icon,
  disabled = false,
  haptic = 'light',
  style,
  textStyle,
}: TactileButtonProps) {
  const scale = useSharedValue(1);
  const reducedMotion = useReducedMotion();

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = () => {
    if (disabled || reducedMotion) return;
    scale.value = withTiming(0.97, { duration: 120, easing: PRESS_EASING });
  };

  const handlePressOut = () => {
    if (reducedMotion) {
      scale.value = 1;
      return;
    }
    scale.value = withTiming(1, { duration: 120, easing: PRESS_EASING });
  };

  const handlePress = () => {
    if (disabled) return;
    if (haptic === 'light') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } else if (haptic === 'medium') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } else if (haptic === 'success') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    onPress();
  };

  const contentColor =
    variant === 'filled'
      ? M3_COLORS.onPrimary
      : variant === 'tertiary'
        ? M3_COLORS.onTertiaryContainer
        : variant === 'tonal'
          ? M3_COLORS.onSecondaryContainer
          : M3_COLORS.primary;

  return (
    <AnimatedPressable
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      disabled={disabled}
      android_ripple={{ color: 'rgba(255,255,255,0.12)' }}
      accessibilityRole="button"
      style={[
        styles.base,
        variant === 'filled' && styles.filled,
        variant === 'tonal' && styles.tonal,
        variant === 'tertiary' && styles.tertiary,
        variant === 'outlined' && styles.outlined,
        variant === 'text' && styles.textBtn,
        disabled && styles.disabled,
        animatedStyle,
        style,
      ]}
    >
      {icon ? (
        <MaterialIcons
          name={icon}
          size={18}
          color={contentColor}
          style={styles.icon}
        />
      ) : null}
      <Text
        style={[styles.label, { color: contentColor }, textStyle]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: M3_SHAPE.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  filled: {
    backgroundColor: M3_COLORS.primary,
  },
  tonal: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
  tertiary: {
    backgroundColor: M3_COLORS.tertiaryContainer,
  },
  outlined: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: M3_COLORS.outline,
  },
  textBtn: {
    backgroundColor: 'transparent',
    paddingHorizontal: 12,
  },
  disabled: {
    opacity: 0.42,
  },
  icon: {
    marginRight: 8,
  },
  label: {
    fontFamily: SANS_FONT,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
});
