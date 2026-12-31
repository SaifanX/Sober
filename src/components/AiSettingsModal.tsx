import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  clearStoredApiKey,
  fetchAvailableModels,
  getStoredApiKey,
  saveStoredApiKey,
  testAiConnection,
} from '../ai/byokClient';
import { AiProvider, getGuardianSnapshot, setSetting } from '../db/database';
import { TactileButton } from './TactileButton';
import { M3_COLORS, M3_SHAPE } from '../theme/tokens';

interface AiSettingsModalProps {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
}

const ENDPOINT_PRESETS: Array<{
  label: string;
  provider: AiProvider;
  baseUrl: string;
  defaultModel: string;
}> = [
  {
    label: 'Google Gemini',
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-3.5-flash-lite',
  },
  {
    label: 'OpenAI',
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
  },
  {
    label: 'JarvisLabs',
    provider: 'openai_compatible',
    baseUrl: 'https://api.jarvislabs.ai/v1',
    defaultModel: 'llama-3.3-70b-instruct',
  },
  {
    label: 'OpenRouter',
    provider: 'openai_compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
  },
  {
    label: 'Groq',
    provider: 'openai_compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'openai/gpt-oss-120b',
  },
  {
    label: 'Custom OpenAI URL',
    provider: 'openai_compatible',
    baseUrl: '',
    defaultModel: '',
  },
];

export function AiSettingsModal({
  visible,
  onClose,
  onSaved,
}: AiSettingsModalProps) {
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [baseUrl, setBaseUrl] = useState(
    'https://generativelanguage.googleapis.com/v1beta'
  );
  const [model, setModel] = useState('gemini-3.5-flash-lite');
  const [apiKey, setApiKey] = useState('');
  const [hasExistingKey, setHasExistingKey] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const { settings } = getGuardianSnapshot();
    setProvider(settings.aiProvider);
    setBaseUrl(settings.aiBaseUrl);
    setModel(settings.aiModel);
    setStatusMessage(null);
    setIsError(false);
    setFetchedModels([]);
    void getStoredApiKey().then((stored) => {
      setHasExistingKey(Boolean(stored));
      setApiKey(stored ?? '');
    });
  }, [visible]);

  const applyPreset = (preset: (typeof ENDPOINT_PRESETS)[number]) => {
    setProvider(preset.provider);
    if (preset.baseUrl) setBaseUrl(preset.baseUrl);
    if (preset.defaultModel) setModel(preset.defaultModel);
    setFetchedModels([]);
    setStatusMessage(null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const handleFetchModels = async () => {
    setLoadingModels(true);
    setStatusMessage(null);
    setIsError(false);
    try {
      const list = await fetchAvailableModels(provider, baseUrl, apiKey);
      setFetchedModels(list);
      if (list.length > 0 && !list.includes(model)) {
        setModel(list[0]);
      }
      setStatusMessage(`Loaded ${list.length} models from endpoint.`);
    } catch (err) {
      setIsError(true);
      setStatusMessage(
        err instanceof Error ? err.message : 'Unable to fetch models.'
      );
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setStatusMessage(null);
    setIsError(false);
    try {
      const msg = await testAiConnection({
        provider,
        baseUrl,
        model,
        apiKey,
      });
      setIsError(false);
      setStatusMessage(msg);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      setIsError(true);
      setStatusMessage(
        err instanceof Error ? err.message : 'Connection failed.'
      );
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSetting('ai_provider', provider);
    setSetting(
      'ai_base_url',
      baseUrl.trim() ||
        (provider === 'gemini'
          ? 'https://generativelanguage.googleapis.com/v1beta'
          : 'https://api.openai.com/v1')
    );
    setSetting(
      'ai_model',
      model.trim() ||
        (provider === 'gemini' ? 'gemini-3.5-flash-lite' : 'gpt-4o-mini')
    );
    await saveStoredApiKey(apiKey);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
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
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <View style={styles.headerTextWrap}>
              <Text style={styles.title}>AI Provider & Model</Text>
              <Text style={styles.subtitle}>
                Optional BYOK — works with Gemini, OpenAI, JarvisLabs, OpenRouter,
                Groq, or any OpenAI-compatible server.
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeIconBtn}
              accessibilityRole="button"
            >
              <MaterialIcons
                name="close"
                size={22}
                color={M3_COLORS.onSurfaceVariant}
              />
            </Pressable>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.fieldLabel}>Quick Provider Presets</Text>
            <View style={styles.chipWrap}>
              {ENDPOINT_PRESETS.map((preset) => {
                const selected =
                  provider === preset.provider &&
                  (preset.baseUrl === ''
                    ? !ENDPOINT_PRESETS.some(
                        (p) => p.baseUrl && p.baseUrl === baseUrl
                      )
                    : baseUrl === preset.baseUrl);
                return (
                  <Pressable
                    key={preset.label}
                    onPress={() => applyPreset(preset)}
                    style={[styles.chip, selected && styles.chipSelected]}
                  >
                    {selected ? (
                      <MaterialIcons
                        name="check"
                        size={15}
                        color={M3_COLORS.onSecondaryContainer}
                        style={styles.chipIcon}
                      />
                    ) : null}
                    <Text
                      style={[
                        styles.chipText,
                        selected && styles.chipTextSelected,
                      ]}
                    >
                      {preset.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.fieldLabel}>Endpoint Base URL</Text>
            <TextInput
              value={baseUrl}
              onChangeText={setBaseUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="https://api.jarvislabs.ai/v1"
              placeholderTextColor={M3_COLORS.outline}
              style={styles.input}
            />

            <Text style={styles.fieldLabel}>
              API Key {hasExistingKey ? '(Saved in SecureStore)' : '(Optional)'}
            </Text>
            <TextInput
              value={apiKey}
              onChangeText={setApiKey}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              placeholder="Paste your API key"
              placeholderTextColor={M3_COLORS.outline}
              style={styles.input}
            />

            <View style={styles.modelHeaderRow}>
              <Text style={styles.fieldLabel}>Model ID</Text>
              <Pressable
                onPress={() => void handleFetchModels()}
                disabled={loadingModels || !apiKey.trim()}
                style={styles.fetchLinkBtn}
              >
                <MaterialIcons
                  name="refresh"
                  size={15}
                  color={
                    apiKey.trim() ? M3_COLORS.primary : M3_COLORS.outline
                  }
                />
                <Text
                  style={[
                    styles.fetchLinkText,
                    !apiKey.trim() && { color: M3_COLORS.outline },
                  ]}
                >
                  {loadingModels ? 'Fetching...' : 'Fetch models'}
                </Text>
              </Pressable>
            </View>

            <TextInput
              value={model}
              onChangeText={setModel}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="e.g. gemini-3.5-flash-lite or openai/gpt-oss-120b"
              placeholderTextColor={M3_COLORS.outline}
              style={styles.input}
            />

            {fetchedModels.length > 0 ? (
              <View style={styles.fetchedContainer}>
                <Text style={styles.fetchedHint}>
                  Tap a model returned by your endpoint ({fetchedModels.length}):
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.horizontalModels}
                >
                  {fetchedModels.slice(0, 40).map((mId) => {
                    const active = model === mId;
                    return (
                      <Pressable
                        key={mId}
                        onPress={() => {
                          setModel(mId);
                          void Haptics.impactAsync(
                            Haptics.ImpactFeedbackStyle.Light
                          );
                        }}
                        style={[styles.chip, active && styles.chipSelected]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            active && styles.chipTextSelected,
                          ]}
                        >
                          {mId}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}

            {statusMessage ? (
              <View
                style={[
                  styles.statusBanner,
                  isError ? styles.statusError : styles.statusSuccess,
                ]}
              >
                <Text
                  style={[
                    styles.statusText,
                    {
                      color: isError
                        ? M3_COLORS.onErrorContainer
                        : M3_COLORS.onSuccessContainer,
                    },
                  ]}
                >
                  {statusMessage}
                </Text>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <View style={styles.row}>
              <TactileButton
                label={testing ? 'Testing...' : 'Test'}
                variant="outlined"
                icon="bolt"
                disabled={testing || !apiKey.trim() || !model.trim()}
                onPress={() => void handleTest()}
                style={styles.flexBtn}
              />
              <TactileButton
                label="Save"
                variant="filled"
                icon="check"
                onPress={() => void handleSave()}
                haptic="none"
                style={styles.flexBtn}
              />
            </View>
            {hasExistingKey ? (
              <TactileButton
                label="Remove saved key"
                variant="text"
                onPress={() => void handleClear()}
                haptic="none"
              />
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '90%',
    backgroundColor: M3_COLORS.surfaceContainer,
    borderTopLeftRadius: M3_SHAPE.extraLarge,
    borderTopRightRadius: M3_SHAPE.extraLarge,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 24,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    marginBottom: 12,
  },
  headerTextWrap: {
    flex: 1,
  },
  title: {
    color: M3_COLORS.onSurface,
    fontSize: 20,
    fontWeight: '700',
  },
  subtitle: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 4,
  },
  closeIconBtn: {
    width: 48,
    height: 48,
    borderRadius: M3_SHAPE.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    gap: 10,
    paddingBottom: 12,
  },
  fieldLabel: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: M3_SHAPE.small,
    backgroundColor: M3_COLORS.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    flexDirection: 'row',
    alignItems: 'center',
  },
  chipSelected: {
    backgroundColor: M3_COLORS.secondaryContainer,
    borderColor: M3_COLORS.primary,
  },
  chipIcon: {
    marginRight: 6,
  },
  chipText: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 13,
    fontWeight: '500',
  },
  chipTextSelected: {
    color: M3_COLORS.onSecondaryContainer,
    fontWeight: '600',
  },
  input: {
    minHeight: 50,
    backgroundColor: M3_COLORS.surface,
    borderRadius: M3_SHAPE.medium,
    borderWidth: 1,
    borderColor: M3_COLORS.outlineVariant,
    color: M3_COLORS.onSurface,
    fontSize: 14,
    paddingHorizontal: 14,
  },
  modelHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  fetchLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  fetchLinkText: {
    color: M3_COLORS.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  fetchedContainer: {
    gap: 8,
  },
  fetchedHint: {
    color: M3_COLORS.onSurfaceVariant,
    fontSize: 12,
  },
  horizontalModels: {
    gap: 8,
  },
  statusBanner: {
    borderRadius: M3_SHAPE.medium,
    padding: 12,
  },
  statusSuccess: {
    backgroundColor: M3_COLORS.successContainer,
  },
  statusError: {
    backgroundColor: M3_COLORS.errorContainer,
  },
  statusText: {
    fontSize: 13,
    lineHeight: 18,
  },
  footer: {
    gap: 8,
    marginTop: 12,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
  },
  flexBtn: {
    flex: 1,
  },
});
