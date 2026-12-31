import React, { useCallback, useMemo, useState } from 'react';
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
import { TimePickerModal } from '../components/TimePickerModal';
import { getGuardianSnapshot, saveSchedules } from '../db/database';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const SCHEDULE_TEMPLATES = [
  { label: 'Sleep', start: 23 * 60, end: 7 * 60, daysMask: 127 },
  { label: 'Morning Work', start: 9 * 60, end: 12 * 60, daysMask: 62 },
  { label: 'Evening Study', start: 18 * 60, end: 21 * 60, daysMask: 127 },
];

function formatMinutes(totalMins: number): string {
  const h = Math.floor(totalMins / 60) % 24;
  const m = totalMins % 60;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

function isRuleActiveNow(rule: FocusScheduleRule): boolean {
  if (!rule.enabled) return false;
  const now = new Date();
  const minNow = now.getHours() * 60 + now.getMinutes();
  const dayIdx = now.getDay();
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

interface TimelineSegment {
  leftPct: number;
  widthPct: number;
}

function computeTodaySegments(rules: FocusScheduleRule[]): TimelineSegment[] {
  const now = new Date();
  const dayIdx = now.getDay();
  const todayBit = 1 << dayIdx;
  const yestBit = 1 << ((dayIdx + 6) % 7);
  const segs: TimelineSegment[] = [];

  for (const r of rules) {
    if (!r.enabled) continue;
    if (r.startMinutes < r.endMinutes) {
      if ((r.daysMask & todayBit) !== 0) {
        segs.push({
          leftPct: (r.startMinutes / 1440) * 100,
          widthPct: ((r.endMinutes - r.startMinutes) / 1440) * 100,
        });
      }
    } else if (r.startMinutes > r.endMinutes) {
      if ((r.daysMask & yestBit) !== 0) {
        segs.push({
          leftPct: 0,
          widthPct: (r.endMinutes / 1440) * 100,
        });
      }
      if ((r.daysMask & todayBit) !== 0) {
        segs.push({
          leftPct: (r.startMinutes / 1440) * 100,
          widthPct: ((1440 - r.startMinutes) / 1440) * 100,
        });
      }
    }
  }
  return segs;
}

export function SchedulesScreen() {
  const [schedules, setSchedules] = useState<FocusScheduleRule[]>(
    () => getGuardianSnapshot().settings.schedules
  );
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [startMinutes, setStartMinutes] = useState(22 * 60 + 30);
  const [endMinutes, setEndMinutes] = useState(6 * 60 + 30);
  const [newDaysMask, setNewDaysMask] = useState(127);
  const [pickerTarget, setPickerTarget] = useState<'start' | 'end' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const reload = useCallback(() => {
    setSchedules(getGuardianSnapshot().settings.schedules);
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload])
  );

  const nowPct = useMemo(() => {
    const now = new Date();
    return ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;
  }, [schedules]);

  const todaySegments = useMemo(
    () => computeTodaySegments(schedules),
    [schedules]
  );

  const toggleSchedule = (id: string, enabled: boolean) => {
    const next = schedules.map((s) => (s.id === id ? { ...s, enabled } : s));
    saveSchedules(next);
    setSchedules(next);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const toggleDayInSchedule = (id: string, dayIdx: number) => {
    const bit = 1 << dayIdx;
    const next = schedules.map((s) => {
      if (s.id !== id) return s;
      const toggled =
        (s.daysMask & bit) !== 0 ? s.daysMask & ~bit : s.daysMask | bit;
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
    if (startMinutes === endMinutes) {
      setFormError('Start and end times cannot be identical.');
      return;
    }
    const created: FocusScheduleRule = {
      id: `sch_${Date.now()}`,
      label: newLabel.trim() || 'Focus Window',
      startMinutes,
      endMinutes,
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
        <View style={styles.headerBlock}>
          <Text style={styles.screenTitle}>Schedules</Text>
          <Text style={styles.screenSub}>
            Auto-lock Play Store and alternate browsers during these windows.
          </Text>
        </View>

        {/* 24-Hour Day Strip */}
        <View style={styles.timelineCard}>
          <View style={styles.timelineHeader}>
            <Text style={styles.timelineTitle}>TODAY&apos;S 24H COVERAGE</Text>
            <Text style={styles.timelineSub}>
              {todaySegments.length > 0
                ? `${todaySegments.length} active window${todaySegments.length > 1 ? 's' : ''}`
                : 'No enabled windows today'}
            </Text>
          </View>

          <View style={styles.timelineTrack}>
            {todaySegments.map((seg, i) => (
              <View
                key={i}
                style={[
                  styles.timelineSeg,
                  { left: `${seg.leftPct}%`, width: `${seg.widthPct}%` },
                ]}
              />
            ))}
            <View style={[styles.nowMarker, { left: `${nowPct}%` }]} />
          </View>

          <View style={styles.timelineLabels}>
            <Text style={styles.tickText}>12a</Text>
            <Text style={styles.tickText}>6a</Text>
            <Text style={styles.tickText}>12p</Text>
            <Text style={styles.tickText}>6p</Text>
            <Text style={styles.tickText}>12a</Text>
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

            <View style={styles.templateRow}>
              {SCHEDULE_TEMPLATES.map((tpl) => (
                <Pressable
                  key={tpl.label}
                  onPress={() => {
                    setNewLabel(tpl.label);
                    setStartMinutes(tpl.start);
                    setEndMinutes(tpl.end);
                    setNewDaysMask(tpl.daysMask);
                    setFormError(null);
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  }}
                  style={styles.templateChip}
                >
                  <Text style={styles.templateText}>{tpl.label}</Text>
                </Pressable>
              ))}
            </View>

            <TextInput
              value={newLabel}
              onChangeText={setNewLabel}
              placeholder="Schedule name (e.g. Evening Study)"
              placeholderTextColor={M3_COLORS.outline}
              style={styles.input}
            />

            <View style={styles.timeRow}>
              <Pressable
                onPress={() => setPickerTarget('start')}
                style={styles.timeBtn}
              >
                <Text style={styles.fieldLabel}>Start Time</Text>
                <Text style={styles.timeBtnVal}>
                  {formatMinutes(startMinutes)}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setPickerTarget('end')}
                style={styles.timeBtn}
              >
                <Text style={styles.fieldLabel}>End Time</Text>
                <Text style={styles.timeBtnVal}>
                  {formatMinutes(endMinutes)}
                </Text>
              </Pressable>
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

        {/* Quick Settings Tile Tip */}
        <View style={styles.tipCard}>
          <MaterialIcons name="bolt" size={20} color={M3_COLORS.primary} />
          <View style={styles.tipTextWrap}>
            <Text style={styles.tipTitle}>Quick Settings Tile</Text>
            <Text style={styles.tipBody}>
              Add &quot;Sober Focus&quot; from Android&apos;s Quick Settings edit
              menu for 1-tap 25-minute sessions from the shade.
            </Text>
          </View>
        </View>
      </ScrollView>

      <TimePickerModal
        visible={pickerTarget !== null}
        title={pickerTarget === 'start' ? 'Start Time' : 'End Time'}
        initialMinutes={pickerTarget === 'start' ? startMinutes : endMinutes}
        onCancel={() => setPickerTarget(null)}
        onConfirm={(mins) => {
          if (pickerTarget === 'start') {
            setStartMinutes(mins);
          } else {
            setEndMinutes(mins);
          }
          setFormError(null);
          setPickerTarget(null);
        }}
      />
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
  headerBlock: {
    gap: 4,
  },
  screenTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  screenSub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 19,
  },
  timelineCard: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 16,
    gap: 10,
  },
  timelineHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  timelineTitle: {
    color: M3_COLORS.outline,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  timelineSub: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 11,
    fontWeight: '600',
  },
  timelineTrack: {
    height: 18,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.full,
    overflow: 'hidden',
    position: 'relative',
  },
  timelineSeg: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: M3_COLORS.primaryContainer,
  },
  nowMarker: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: M3_COLORS.primary,
  },
  timelineLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  tickText: {
    color: M3_COLORS.outline,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  card: {
    backgroundColor: M3_COLORS.surfaceContainer,
    borderRadius: M3_SHAPE.large,
    padding: 18,
    gap: 14,
  },
  cardActive: {
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: 'rgba(168, 199, 250, 0.25)',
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
  templateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  templateChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: M3_SHAPE.full,
    backgroundColor: M3_COLORS.surface,
  },
  templateText: {
    color: M3_COLORS.primary,
    fontSize: 12,
    fontWeight: '600',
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
  timeBtn: {
    flex: 1,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    padding: 12,
    gap: 3,
  },
  fieldLabel: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 11,
    fontWeight: '600',
  },
  timeBtnVal: {
    color: M3_COLORS.primary,
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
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
  tipTextWrap: {
    flex: 1,
    gap: 3,
  },
  tipTitle: {
    color: M3_COLORS.onSurface,
    fontSize: 14,
    fontWeight: '600',
  },
  tipBody: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 17,
  },
});
