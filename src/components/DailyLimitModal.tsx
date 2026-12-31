import React from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  InstalledAppInfo,
  openPermissionSettings,
} from '../../modules/guardian-blocker';
import { TactileButton } from './TactileButton';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

interface DailyLimitModalProps {
  visible: boolean;
  app: InstalledAppInfo | null;
  currentLimit: number;
  usedToday: number;
  hasUsageAccess: boolean;
  onClose: () => void;
  onSelectLimit: (minutes: number) => void;
}

const LIMIT_PRESETS = [
  { label: 'No Limit', value: 0 },
  { label: '10m', value: 10 },
  { label: '15m', value: 15 },
  { label: '30m', value: 30 },
  { label: '45m', value: 45 },
  { label: '1h', value: 60 },
  { label: '2h', value: 120 },
];

export function DailyLimitModal({
  visible,
  app,
  currentLimit,
  usedToday,
  hasUsageAccess,
  onClose,
  onSelectLimit,
}: DailyLimitModalProps) {
  if (!app) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.titleRow}>
            <View style={styles.titleWrap}>
              <Text style={styles.title} numberOfLines={1}>
                Daily Limit · {app.label}
              </Text>
              <Text style={styles.sub}>
                {usedToday > 0
                  ? `${usedToday}m used today`
                  : 'Tracks daily foreground time on Android'}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <MaterialIcons
                name="close"
                size={20}
                color={M3_COLORS.onSurfaceVariant}
              />
            </Pressable>
          </View>

          {!hasUsageAccess ? (
            <Pressable
              onPress={() => {
                openPermissionSettings('usageStats');
                onClose();
              }}
              style={styles.warnBox}
            >
              <MaterialIcons
                name="query-stats"
                size={18}
                color={M3_COLORS.onTertiaryContainer}
              />
              <Text style={styles.warnText}>
                Usage Access isn&apos;t granted yet — tap to enable it so daily
                limits can count minutes.
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.grid}>
            {LIMIT_PRESETS.map((opt) => {
              const selected = currentLimit === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => {
                    onSelectLimit(opt.value);
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    onClose();
                  }}
                  style={[styles.chip, selected && styles.chipSelected]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      selected && styles.chipTextSelected,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <TactileButton label="Done" variant="text" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.extraLarge,
    padding: 20,
    gap: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    color: M3_COLORS.onSurface,
    fontSize: 18,
    fontWeight: '700',
  },
  sub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: M3_SHAPE.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: M3_COLORS.surface,
  },
  warnBox: {
    backgroundColor: M3_COLORS.tertiaryContainer,
    borderRadius: M3_SHAPE.medium,
    padding: 12,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  warnText: {
    flex: 1,
    color: M3_COLORS.onTertiaryContainer,
    fontSize: 12,
    lineHeight: 17,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minWidth: '30%',
    flexGrow: 1,
    minHeight: 46,
    borderRadius: M3_SHAPE.medium,
    backgroundColor: M3_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  chipSelected: {
    backgroundColor: M3_COLORS.primaryContainer,
  },
  chipText: {
    color: M3_COLORS.onSurface,
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  chipTextSelected: {
    color: M3_COLORS.onPrimaryContainer,
  },
});
