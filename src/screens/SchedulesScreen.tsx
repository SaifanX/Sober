import React, { useCallback, useState } from 'react';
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
import { MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { FocusScheduleRule } from '../../modules/guardian-blocker';
import { TactileButton } from '../components/TactileButton';
import {
  getGuardianSnapshot,
  saveSchedules,
} from '../db/database';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function formatMinutes(totalMins: number): string {
  const h = Math.floor(totalMins / 60) % 24;
  const m = totalMins % 60;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

function parseTimeToMinutes(hhmm: string): number | null {
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function isRuleActiveNow(rule: FocusScheduleRule): boolean {
  if (!rule.enabled) return false;
  const now = new Date();
  const minNow = now.getHours() * 60 + now.getMinutes();
  const dayIdx = now.getDay(); // 0=Sun..6=Sat matches Calendar.DAY_OF_WEEK - 1
  const todayBit = 1 << dayIdx;
  const yestBit = 1 << ((dayIdx + 6) % 7);

  if (rule.startMinutes < rule.endMinutes) {
    return (
      (rule.daysMask & todayBit) !== 0 &&
      minNow >= rule.startMinutes &&
      minNow < rule.endMinutes
    );
  }
  if (rule.startMinutes > rule.endMinutes) {
    return (
      ((rule.daysMask & todayBit) !== 0 && minNow >= rule.startMinutes) ||
      ((rule.daysMask & yestBit) !== 0 && minNow < rule.endMinutes)
    );
  }
  return false;
}

export function SchedulesScreen() {
  const [schedules, setSchedules] = useState<FocusScheduleRule[]>(
    () => getGuardianSnapshot().settings.schedules
  );
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newStart, setNewStart] = useState('22:30');
  const [newEnd, setNewEnd] = useState('06:30');
  const [newDaysMask, setNewDaysMask] = useState(127);
  const [formError, setFormError] = useState<string | null>(null);

  const reload = useCallback(() => {
    setSchedules(getGuardianSnapshot().settings.schedules);
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload])
  );

  const toggleSchedule = (id: string, enabled: boolean) => {
    const next = schedules.map((s) =>
      s.id === id ? { ...s, enabled } : s
    );
    saveSchedules(next);
    setSchedules(next);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const toggleDayInSchedule = (id: string, dayIdx: number) => {
    const bit = 1 << dayIdx;
    const next = schedules.map((s) => {
      if (s.id !== id) return s;
      const toggled = (s.daysMask & bit) !== 0 ? s.daysMask & ~bit : s.daysMask | bit;
      return { ...s, daysMask: toggled === 0 ? bit : toggled };
    });
    saveSchedules(next);
    setSchedules(next);
  };

  const deleteSchedule = (id: string) => {
    const next = schedules.filter((s) => s.id !== id);
    saveSchedules(next);
    setSchedules(next);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const handleCreateSchedule = () => {
    const startMins = parseTimeToMinutes(newStart);
    const endMins = parseTimeToMinutes(newEnd);
    if (startMins === null || endMins === null || startMins === endMins) {
      setFormError('Enter valid 24h times like 09:00 and 17:00.');
      return;
    }
    const created: FocusScheduleRule = {
      id: `sch_${Date.now()}`,
      label: newLabel.trim() || 'Focus Schedule',
      startMinutes: startMins,
      endMinutes: endMins,
      daysMask: newDaysMask || 127,
      enabled: true,
    };
    const next = [...schedules, created];
    saveSchedules(next);
    setSchedules(next);
    setNewLabel('');
    setFormError(null);
    setShowAddForm(false);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
            <Text style={styles.screenTitle}>Schedules</Text>
            <Text style={styles.screenSub}>
              Automatically enforce Play Store & alternate browser locks during
              sleep or deep-work hours.
            </Text>
          </View>
        </View>

        {schedules.map((item) => {
          const activeNow = isRuleActiveNow(item);
          return (
            <View
              key={item.id}
              style={[styles.card, activeNow && styles.cardActive]}
            >
              <View style={styles.cardTop}>
                <View style={styles.cardTitleWrap}>
                  <View style={styles.titleLine}>
                    <Text style={styles.cardTitle}>{item.label}</Text>
                    {activeNow ? (
                      <View style={styles.activeBadge}>
                        <Text style={styles.activeBadgeText}>Active now</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.timeRange}>
                    {formatMinutes(item.startMinutes)} —{' '}
                    {formatMinutes(item.endMinutes)}
                  </Text>
                </View>

                <Switch
                  value={item.enabled}
                  onValueChange={(val) => toggleSchedule(item.id, val)}
                  trackColor={{
                    false: M3_COLORS.surfaceContainerHighest,
                    true: M3_COLORS.primary,
                  }}
                  thumbColor={
                    item.enabled ? M3_COLORS.onPrimary : M3_COLORS.outline
                  }
                />
              </View>

              <View style={styles.daysRow}>
                {DAY_LABELS.map((letter, idx) => {
                  const selected = (item.daysMask & (1 << idx)) !== 0;
                  return (
                    <Pressable
                      key={idx}
                      onPress={() => toggleDayInSchedule(item.id, idx)}
                      style={[
                        styles.dayChip,
                        selected && styles.dayChipSelected,
                      ]}
                    >
                      <Text
                        style={[
                          styles.dayText,
                          selected && styles.dayTextSelected,
                        ]}
                      >
                        {letter}
                      </Text>
                    </Pressable>
                  );
                })}
                <View style={styles.spacer} />
                <Pressable
                  onPress={() => deleteSchedule(item.id)}
                  style={styles.deleteBtn}
                  accessibilityRole="button"
                >
                  <MaterialIcons
                    name="delete-outline"
                    size={20}
                    color={M3_COLORS.error}
                  />
                </Pressable>
              </View>
            </View>
          );
        })}

        {showAddForm ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>New Schedule</Text>
            <TextInput
              value={newLabel}
              onChangeText={setNewLabel}
              placeholder="Label (e.g. Evening Study)"
              placeholderTextColor={M3_COLORS.outline}
              style={styles.input}
            />
            <View style={styles.timeRow}>
              <View style={styles.timeField}>
                <Text style={styles.fieldLabel}>Start (24h HH:MM)</Text>
                <TextInput
                  value={newStart}
                  onChangeText={setNewStart}
                  placeholder="22:30"
                  placeholderTextColor={M3_COLORS.outline}
                  style={styles.input}
                />
              </View>
              <View style={styles.timeField}>
                <Text style={styles.fieldLabel}>End (24h HH:MM)</Text>
                <TextInput
                  value={newEnd}
                  onChangeText={setNewEnd}
                  placeholder="06:30"
                  placeholderTextColor={M3_COLORS.outline}
                  style={styles.input}
                />
              </View>
            </View>

            <View style={styles.daysRow}>
              {DAY_LABELS.map((letter, idx) => {
                const bit = 1 << idx;
                const selected = (newDaysMask & bit) !== 0;
                return (
                  <Pressable
                    key={idx}
                    onPress={() => {
                      const next = selected
                        ? newDaysMask & ~bit
                        : newDaysMask | bit;
                      setNewDaysMask(next === 0 ? bit : next);
                    }}
                    style={[
                      styles.dayChip,
                      selected && styles.dayChipSelected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.dayText,
                        selected && styles.dayTextSelected,
                      ]}
                    >
                      {letter}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {formError ? <Text style={styles.error}>{formError}</Text> : null}

            <View style={styles.timeRow}>
              <TactileButton
                label="Cancel"
                variant="outlined"
                onPress={() => {
                  setShowAddForm(false);
                  setFormError(null);
                }}
                style={styles.flexBtn}
              />
              <TactileButton
                label="Save Schedule"
                variant="filled"
                onPress={handleCreateSchedule}
                haptic="none"
                style={styles.flexBtn}
              />
            </View>
          </View>
        ) : (
          <TactileButton
            label="Add Schedule"
            variant="tonal"
            icon="add"
            onPress={() => setShowAddForm(true)}
          />
        )}

        {/* Quick Tile Info Card */}
        <View style={styles.tipCard}>
          <MaterialIcons
            name="bolt"
            size={22}
            color={M3_COLORS.primary}
          />
          <View style={styles.headerText}>
            <Text style={styles.tipTitle}>Android Quick Settings Tile</Text>
            <Text style={styles.tipBody}>
              Swipe down your notification shade twice, tap the pencil icon, and
              drag "Sober Focus" into your tiles for 1-tap 25-minute focus
              sessions from anywhere.
            </Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: M3_COLORS.background,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 18,
    paddingBottom: 36,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerText: {
    flex: 1,
    gap: 4,
  },
  screenTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 26,
    fontWeight: '700',
  },
  screenSub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 19,
  },
  card: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 18,
    gap: 14,
  },
  cardActive: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  cardTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 17,
    fontWeight: '600',
  },
  activeBadge: {
    backgroundColor: M3_COLORS.primaryContainer,
    borderRadius: M3_SHAPE.full,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  activeBadgeText: {
    color: M3_COLORS.onPrimaryContainer,
    fontSize: 11,
    fontWeight: '700',
  },
  timeRange: {
    color: M3_COLORS.primary,
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  daysRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dayChip: {
    width: 34,
    height: 34,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayChipSelected: {
    backgroundColor: M3_COLORS.secondaryContainer,
  },
  dayText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  dayTextSelected: {
    color: M3_COLORS.onSecondaryContainer,
  },
  spacer: {
    flex: 1,
  },
  deleteBtn: {
    width: 40,
    height: 40,
    borderRadius: M3_SHAPE.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minHeight: 48,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    color: M3_COLORS.onSurface,
    fontSize: 14,
    paddingHorizontal: 14,
  },
  timeRow: {
    flexDirection: 'row',
    gap: 10,
  },
  timeField: {
    flex: 1,
    gap: 6,
  },
  fieldLabel: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
  },
  flexBtn: {
    flex: 1,
  },
  error: {
    color: M3_COLORS.error,
    fontSize: 12,
  },
  tipCard: {
    backgroundColor: M3_COLORS.surfaceContainerLow,
    borderRadius: M3_SHAPE.large,
    padding: 16,
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
  },
  tipTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 14,
    fontWeight: '600',
  },
  tipBody: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 18,
  },
});
