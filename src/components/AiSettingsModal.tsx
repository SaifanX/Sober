import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  AiProvider,
  clearStoredApiKey,
  getStoredApiKey,
  saveStoredApiKey,
} from '../ai/byokClient';
import { getGuardianSnapshot, setSetting } from '../db/database';
import { TactileButton } from './TactileButton';
import { COLORS, MONO_FONT, RADIUS } from '../theme/tokens';

interface AiSettingsModalProps {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function AiSettingsModal({
  visible,
  onClose,
  onSaved,
}: AiSettingsModalProps) {
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [model, setModel] = useState('gemini-2.5-flash');
  const [apiKey, setApiKey] = useState('');
  const [hasExistingKey, setHasExistingKey] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const { settings } = getGuardianSnapshot();
    setProvider(settings.aiProvider);
    setModel(settings.aiModel);
    setStatusMessage(null);
    void getStoredApiKey().then((stored) => {
      setHasExistingKey(Boolean(stored));
      setApiKey(stored ?? '');
    });
  }, [visible]);

  const handleSelectProvider = (next: AiProvider) => {
    setProvider(next);
    if (next === 'gemini' && (model === 'gpt-4o-mini' || !model.trim())) {
      setModel('gemini-2.5-flash');
    } else if (next === 'openai' && (model.startsWith('gemini') || !model.trim())) {
      setModel('gpt-4o-mini');
    }
  };

  const handleSave = async () => {
    setSetting('ai_provider', provider);
    setSetting(
      'ai_model',
      model.trim() || (provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini')
    );
    await saveStoredApiKey(apiKey);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setStatusMessage(
      apiKey.trim()
        ? 'Key stored locally in device SecureStore.'
        : 'API key cleared. 100% offline deterministic mode.'
    );
    onSaved();
    onClose();
  };

  const handleClear = async () => {
    await clearStoredApiKey();
    setApiKey('');
    setHasExistingKey(false);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onSaved();
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.eyebrow}>OPTIONAL BYOK AI LAYER</Text>
          <Text style={styles.title}>Local Bring-Your-Own-Key</Text>
          <Text style={styles.desc}>
            100% optional. Stored strictly on-device in SecureStore. Core 0ms
            blocking never depends on network or AI.
          </Text>

          <View style={styles.providerRow}>
            <Pressable
              onPress={() => handleSelectProvider('gemini')}
              style={[
                styles.providerPill,
                provider === 'gemini' && styles.providerPillActive,
              ]}
            >
              <Text
                style={[
                  styles.providerText,
                  provider === 'gemini' && styles.providerTextActive,
                ]}
              >
                GEMINI API
              </Text>
            </Pressable>
            <Pressable
              onPress={() => handleSelectProvider('openai')}
              style={[
                styles.providerPill,
                provider === 'openai' && styles.providerPillActive,
              ]}
            >
              <Text
                style={[
                  styles.providerText,
                  provider === 'openai' && styles.providerTextActive,
                ]}
              >
                OPENAI API
              </Text>
            </Pressable>
          </View>

          <Text style={styles.label}>MODEL ID</Text>
          <TextInput
            value={model}
            onChangeText={setModel}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="gemini-2.5-flash"
            placeholderTextColor={COLORS.muted}
            style={styles.input}
          />

          <Text style={styles.label}>
            API KEY {hasExistingKey ? '(CONFIGURED)' : '(OPTIONAL)'}
          </Text>
          <TextInput
            value={apiKey}
            onChangeText={setApiKey}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            placeholder={
              provider === 'gemini' ? 'AIza...' : 'sk-...'
            }
            placeholderTextColor={COLORS.muted}
            style={styles.input}
          />

          {statusMessage ? (
            <Text style={styles.status}>{statusMessage}</Text>
          ) : null}

          <View style={styles.actions}>
            <TactileButton
              label="SAVE KEY"
              variant="primary"
              onPress={() => void handleSave()}
              haptic="none"
              style={styles.actionBtn}
            />
            {hasExistingKey ? (
              <TactileButton
                label="REMOVE KEY"
                variant="secondary"
                onPress={() => void handleClear()}
                haptic="none"
                style={styles.actionBtn}
              />
            ) : null}
            <TactileButton
              label="CANCEL"
              variant="ghost"
              onPress={onClose}
              haptic="none"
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
    backgroundColor: 'rgba(0,0,0,0.88)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS,
    padding: 18,
  },
  eyebrow: {
    color: COLORS.accent,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  title: {
    color: COLORS.text,
    fontSize: 18,
    fontWeight: '700',
    marginTop: 6,
  },
  desc: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 6,
    marginBottom: 14,
  },
  providerRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  providerPill: {
    flex: 1,
    minHeight: 48,
    borderRadius: RADIUS,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerPillActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  providerText: {
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
  },
  providerTextActive: {
    color: COLORS.onAccent,
  },
  label: {
    color: COLORS.muted,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 6,
  },
  input: {
    minHeight: 48,
    borderRadius: RADIUS,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    color: COLORS.text,
    fontFamily: MONO_FONT,
    fontSize: 13,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  status: {
    color: COLORS.gold,
    fontFamily: MONO_FONT,
    fontSize: 12,
    marginBottom: 10,
  },
  actions: {
    gap: 8,
    marginTop: 4,
  },
  actionBtn: {
    width: '100%',
  },
});
