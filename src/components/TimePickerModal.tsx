import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { TactileButton } from './TactileButton';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

interface TimePickerModalProps {
  visible: boolean;
  title: string;
  initialMinutes: number;
  onCancel: () => void;
  onConfirm: (totalMinutes: number) => void;
}

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTE_CHIPS = [0, 5, 10, 15, 20, 30, 45, 50];

function splitMinutes(total: number): {
  hour12: number;
  minute: number;
  isPm: boolean;
} {
  const safe = ((total % 1440) + 1440) % 1440;
  const h24 = Math.floor(safe / 60);
  const minute = safe % 60;
  const isPm = h24 >= 12;
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute, isPm };
}

function combineMinutes(hour12: number, minute: number, isPm: boolean): number {
  const baseHour = hour12 % 12;
  const h24 = isPm ? baseHour + 12 : baseHour;
  return h24 * 60 + minute;
}

export function TimePickerModal({
  visible,
  title,
  initialMinutes,
  onCancel,
  onConfirm,
}: TimePickerModalProps) {
  const initial = splitMinutes(initialMinutes);
  const [hour12, setHour12] = useState(initial.hour12);
  const [minute, setMinute] = useState(initial.minute);
  const [isPm, setIsPm] = useState(initial.isPm);

  useEffect(() => {
    if (!visible) return;
    const next = splitMinutes(initialMinutes);
    setHour12(next.hour12);
    setMinute(next.minute);
    setIsPm(next.isPm);
  }, [visible, initialMinutes]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.previewText}>
              {hour12}:{String(minute).padStart(2, '0')} {isPm ? 'PM' : 'AM'}
            </Text>
          </View>

          <View style={styles.ampmRow}>
            {(['AM', 'PM'] as const).map((period) => {
              const selected = (period === 'PM') === isPm;
              return (
                <Pressable
                  key={period}
                  onPress={() => {
                    setIsPm(period === 'PM');
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  }}
                  style={[styles.ampmBtn, selected && styles.ampmBtnActive]}
                >
                  <Text
                    style={[styles.ampmText, selected && styles.ampmTextActive]}
                  >
                    {period}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.sectionLabel}>Hour</Text>
          <View style={styles.grid}>
            {HOURS_12.map((h) => {
              const selected = h === hour12;
              return (
                <Pressable
                  key={h}
                  onPress={() => {
                    setHour12(h);
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  }}
                  style={[styles.cell, selected && styles.cellSelected]}
                >
                  <Text
                    style={[
                      styles.cellText,
                      selected && styles.cellTextSelected,
                    ]}
                  >
                    {h}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.sectionLabel}>Minute</Text>
          <View style={styles.minuteRow}>
            {MINUTE_CHIPS.map((m) => {
              const selected = m === minute;
              return (
                <Pressable
                  key={m}
                  onPress={() => {
                    setMinute(m);
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  }}
                  style={[styles.minChip, selected && styles.cellSelected]}
                >
                  <Text
                    style={[
                      styles.cellText,
                      selected && styles.cellTextSelected,
                    ]}
                  >
                    :{String(m).padStart(2, '0')}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.actionsRow}>
            <TactileButton
              label="Cancel"
              variant="text"
              onPress={onCancel}
              style={styles.flexBtn}
            />
            <TactileButton
              label="Set Time"
              variant="filled"
              onPress={() => onConfirm(combineMinutes(hour12, minute, isPm))}
              haptic="none"
              style={styles.flexBtn}
            />
          </View>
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
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    fontWeight: '600',
  },
  previewText: {
    color: M3_COLORS.primary,
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  ampmRow: {
    flexDirection: 'row',
    gap: 8,
  },
  ampmBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ampmBtnActive: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
  ampmText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    fontWeight: '700',
  },
  ampmTextActive: {
    color: M3_COLORS.onSecondaryContainer,
  },
  sectionLabel: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  cell: {
    width: '22%',
    flexGrow: 1,
    minHeight: 42,
    borderRadius: M3_SHAPE.medium,
    backgroundColor: M3_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  minuteRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  minChip: {
    width: '22%',
    flexGrow: 1,
    minHeight: 40,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellSelected: {
    backgroundColor: M3_COLORS.primaryContainer,
  },
  cellText: {
    color: M3_COLORS.onSurface,
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  cellTextSelected: {
    color: M3_COLORS.onPrimaryContainer,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  flexBtn: {
    flex: 1,
  },
});
