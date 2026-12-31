import * as SecureStore from 'expo-secure-store';
import {
  AiProvider,
  getGuardianSnapshot,
  setSetting,
} from '../db/database';
import {
  InstalledAppInfo,
  InterceptEvent,
} from '../../modules/guardian-blocker';

const API_KEY_STORAGE_KEY = 'sober_byok_api_key';
const FETCH_TIMEOUT_MS = 15_000;

export interface ProposedRuleDiff {
  packagesToBlock: Array<{ packageName: string; label: string }>;
  urlPatternsToBlock: string[];
  rationale: string;
}

export async function getStoredApiKey(): Promise<string | null> {
  try {
    const val = await SecureStore.getItemAsync(API_KEY_STORAGE_KEY);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

export async function saveStoredApiKey(key: string): Promise<void> {
  const trimmed = key.trim();
  if (!trimmed) {
    await SecureStore.deleteItemAsync(API_KEY_STORAGE_KEY);
    return;
  }
  await SecureStore.setItemAsync(API_KEY_STORAGE_KEY, trimmed);
}

export async function clearStoredApiKey(): Promise<void> {
  await SecureStore.deleteItemAsync(API_KEY_STORAGE_KEY);
}

export function normalizeBaseUrl(rawUrl: string, provider: AiProvider): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return provider === 'gemini'
      ? 'https://generativelanguage.googleapis.com/v1beta'
      : 'https://api.openai.com/v1';
  }
  if (provider === 'gemini') {
    return trimmed.replace(/\/models.*$/i, '');
  }
  return trimmed
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '');
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function callModelDirect(opts: {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  systemPrompt: string;
  userPrompt: string;
  expectJson: boolean;
}): Promise<string> {
  const base = normalizeBaseUrl(opts.baseUrl, opts.provider);

  if (opts.provider === 'gemini') {
    const endpoint = `${base}/models/${encodeURIComponent(
      opts.model
    )}:generateContent`;

    const response = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': opts.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: opts.systemPrompt }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: opts.userPrompt }],
          },
        ],
        generationConfig: {
          temperature: opts.expectJson ? 0.2 : 0.6,
          ...(opts.expectJson ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Gemini API ${response.status}: ${errText.slice(0, 140)}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) throw new Error('Empty Gemini response.');
    return text;
  }

  const endpoint = `${base}/chat/completions`;

  const doOpenAiFetch = async (withResponseFormat: boolean) => {
    return fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
      },
      body: JSON.stringify({
        model: opts.model,
        temperature: opts.expectJson ? 0.2 : 0.6,
        ...(withResponseFormat
          ? { response_format: { type: 'json_object' } }
          : {}),
        messages: [
          { role: 'system', content: opts.systemPrompt },
          { role: 'user', content: opts.userPrompt },
        ],
      }),
    });
  };

  let response = await doOpenAiFetch(opts.expectJson);

  if (
    !response.ok &&
    opts.expectJson &&
    (response.status === 400 || response.status === 422)
  ) {
    response = await doOpenAiFetch(false);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`API ${response.status}: ${errText.slice(0, 160)}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('Empty response from model endpoint.');
  return text;
}

async function callByokModel(
  systemPrompt: string,
  userPrompt: string,
  expectJson: boolean
): Promise<string> {
  const apiKey = await getStoredApiKey();
  if (!apiKey) {
    throw new Error('No BYOK API key configured.');
  }

  const { settings } = getGuardianSnapshot();
  return callModelDirect({
    provider: settings.aiProvider,
    baseUrl: settings.aiBaseUrl,
    model: settings.aiModel,
    apiKey,
    systemPrompt,
    userPrompt,
    expectJson,
  });
}

export async function fetchAvailableModels(
  provider: AiProvider,
  rawBaseUrl: string,
  apiKey: string
): Promise<string[]> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('Enter an API key first to fetch models.');
  }

  const base = normalizeBaseUrl(rawBaseUrl, provider);

  if (provider === 'gemini') {
    const res = await fetchWithTimeout(`${base}/models`, {
      headers: { 'x-goog-api-key': key },
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(
        `Failed to list Gemini models (${res.status}): ${txt.slice(0, 120)}`
      );
    }
    const json = (await res.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    return (json.models ?? [])
      .filter((m) =>
        m.supportedGenerationMethods?.includes('generateContent')
      )
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .filter(Boolean)
      .sort();
  }

  const candidateUrls = base.endsWith('/v1')
    ? [`${base}/models`]
    : [`${base}/models`, `${base}/v1/models`];

  let lastStatus = 0;
  for (const url of candidateUrls) {
    const res = await fetchWithTimeout(url, {
      headers: { Authorization: `Bearer ${key}` },
    });
    lastStatus = res.status;
    if (!res.ok) continue;
    const json = (await res.json()) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };
    const ids = (json.data ?? json.models ?? [])
      .map((item) => {
        if (typeof item.id === 'string') return item.id;
        if ('name' in item && typeof item.name === 'string') return item.name;
        return '';
      })
      .filter((id): id is string => id.length > 0)
      .sort();
    if (ids.length > 0) return ids;
  }

  throw new Error(
    `Could not fetch model list (HTTP ${lastStatus || 'error'}). Enter your model ID manually.`
  );
}

export async function testAiConnection(opts: {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
}): Promise<string> {
  const start = Date.now();
  const reply = await callModelDirect({
    provider: opts.provider,
    baseUrl: opts.baseUrl,
    model: opts.model.trim(),
    apiKey: opts.apiKey.trim(),
    systemPrompt: 'Reply with two words: Connected OK.',
    userPrompt: 'Ping',
    expectJson: false,
  });
  const ms = Date.now() - start;
  return `Connected in ${ms}ms (${reply.slice(0, 32)})`;
}

function extractJsonObject<T>(raw: string): T {
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  const slice =
    firstBrace !== -1 && lastBrace > firstBrace
      ? stripped.slice(firstBrace, lastBrace + 1)
      : stripped;
  return JSON.parse(slice) as T;
}

export async function generateDynamicFrictionPool(
  focusLabel: string
): Promise<string[]> {
  const hour = new Date().getHours();
  const timeOfDay =
    hour >= 22 || hour < 5
      ? 'late night'
      : hour < 12
        ? 'morning'
        : hour < 17
          ? 'afternoon'
          : 'evening';

  const systemPrompt =
    'You write short grounding sentences for Sober, an Android focus blocker. Return strict JSON only: {"sentences": string[]}.';
  const userPrompt = [
    `Generate 12 distinct plain-ASCII sentences (no quotes, no apostrophes, no hyphens, no emojis, no newlines, 10 to 14 words each).`,
    `Context: session="${focusLabel}", time="${timeOfDay}".`,
    `Each sentence should state choosing "${focusLabel}" over autopilot scrolling right now.`,
  ].join('\n');

  const raw = await callByokModel(systemPrompt, userPrompt, true);
  const parsed = extractJsonObject<{ sentences?: unknown }>(raw);
  const valid = Array.isArray(parsed.sentences)
    ? parsed.sentences
        .filter((s): s is string => typeof s === 'string')
        .map((s) =>
          s
            .replace(/[-–—]/g, ' ')
            .replace(/[^a-zA-Z0-9 ,.]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
        )
        .filter((s) => {
          const words = s.split(' ').filter(Boolean);
          return words.length >= 8 && words.length <= 18;
        })
    : [];

  if (valid.length === 0) {
    throw new Error('Model did not return valid friction sentences.');
  }

  setSetting('ai_sentence_pool', JSON.stringify(valid));
  setSetting('unlock_sentence', valid[0]);
  return valid;
}

export async function buildRulesFromNaturalLanguage(
  requestText: string,
  installedApps: InstalledAppInfo[]
): Promise<ProposedRuleDiff> {
  // Include ALL installed apps (compact format) so R-Z packages (Reddit, Snapchat, TikTok, X, YouTube) are never clipped
  const compactApps = installedApps
    .map((a) => `${a.label}|${a.packageName}`)
    .join('\n');

  const systemPrompt =
    'Map a user distraction-blocking request to exact Android package names from the provided list (format Label|packageName) and clean domain/path URL rules. Return strict JSON only: {"packagesToBlock":[{"packageName":string,"label":string}],"urlPatternsToBlock":string[],"rationale":string}. Never invent package names not in the provided list.';
  const userPrompt = `User request: "${requestText}"\n\nInstalled apps:\n${compactApps}`;

  const raw = await callByokModel(systemPrompt, userPrompt, true);
  const parsed = extractJsonObject<{
    packagesToBlock?: Array<{ packageName?: string; label?: string }>;
    urlPatternsToBlock?: string[];
    rationale?: string;
  }>(raw);

  const installedSet = new Map(
    installedApps.map((app) => [app.packageName, app.label])
  );

  const packagesToBlock = (parsed.packagesToBlock ?? [])
    .filter(
      (item): item is { packageName: string; label?: string } =>
        typeof item?.packageName === 'string' && installedSet.has(item.packageName)
    )
    .map((item) => ({
      packageName: item.packageName,
      label: installedSet.get(item.packageName) || item.label || item.packageName,
    }));

  const urlPatternsToBlock = (parsed.urlPatternsToBlock ?? [])
    .filter((u): u is string => typeof u === 'string')
    .map((u) =>
      u
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^(www\.|m\.|mobile\.)/, '')
        .replace(/\/+$/, '')
    )
    .filter((u) => u.length >= 3 && u.includes('.'));

  return {
    packagesToBlock,
    urlPatternsToBlock,
    rationale: parsed.rationale?.trim() || 'Matched rules from your installed apps.',
  };
}

function getLocalDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function generateDailyPatternMirror(
  events: InterceptEvent[],
  totalCount: number
): Promise<string> {
  const today = getLocalDateKey();
  if (totalCount === 0 || events.length === 0) {
    const emptyText =
      'Zero distraction intercepts logged today. Your boundary held cleanly.';
    setSetting(
      'ai_daily_mirror',
      JSON.stringify({ date: today, text: emptyText })
    );
    return emptyText;
  }

  const buckets = new Map<string, number>();
  for (const ev of events) {
    const d = new Date(ev.ts);
    const hourStr = String(d.getHours()).padStart(2, '0');
    const key = `${hourStr}:00 | ${ev.target}`;
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  const summaryLines = Array.from(buckets.entries())
    .map(([k, count]) => `${k} x${count}`)
    .join('\n');

  const systemPrompt =
    'Write a razor-sharp 2-sentence behavioral observation for Sober. No emojis, no bullet points, max 42 words total.';
  const userPrompt = `Total intercepts today: ${totalCount}\nRecent hourly breakdown:\n${summaryLines}\n\nWrite 2 concise sentences noting the peak window/app and one concrete schedule or mode adjustment.`;

  const text = await callByokModel(systemPrompt, userPrompt, false);
  const clean = text.replace(/\s+/g, ' ').trim();
  setSetting('ai_daily_mirror', JSON.stringify({ date: today, text: clean }));
  return clean;
}
