import * as SecureStore from 'expo-secure-store';
import {
  AiProvider,
  getGuardianSnapshot,
  setSetting,
  SelectorOverrides,
} from '../db/database';
import {
  InstalledAppInfo,
  InterceptEvent,
} from '../../modules/guardian-blocker';

const API_KEY_STORAGE_KEY = 'sober_byok_api_key';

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

    const response = await fetch(endpoint, {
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

  // OpenAI or any OpenAI-compatible server (JarvisLabs, OpenRouter, Groq, vLLM, Ollama, etc.)
  const endpoint = `${base}/chat/completions`;

  const doOpenAiFetch = async (withResponseFormat: boolean) => {
    return fetch(endpoint, {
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

  // Many custom OpenAI-compatible servers (vLLM / llama.cpp / JarvisLabs hosted models) reject response_format
  if (!response.ok && opts.expectJson && (response.status === 400 || response.status === 422)) {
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
    const res = await fetch(`${base}/models`, {
      headers: { 'x-goog-api-key': key },
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Failed to list Gemini models (${res.status}): ${txt.slice(0, 120)}`);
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
    const res = await fetch(url, {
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
    'You write anti-impulse typing gate sentences for Sober. Return strict JSON only: {"sentences": string[]}.';
  const userPrompt = [
    `Generate 12 distinct plain-ASCII sentences (no quotes, no emojis, no newlines, 20 to 26 words each).`,
    `Context: session="${focusLabel}", time="${timeOfDay}".`,
    `Each sentence must calmly confront the urge to open a blocked app right now and affirm staying focused on "${focusLabel}".`,
    `Vary sentence openings and phrasing so muscle memory cannot memorize one pattern.`,
  ].join('\n');

  const raw = await callByokModel(systemPrompt, userPrompt, true);
  const parsed = extractJsonObject<{ sentences?: unknown }>(raw);
  const valid = Array.isArray(parsed.sentences)
    ? parsed.sentences
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.replace(/[^a-zA-Z0-9 ,.']/g, '').replace(/\s+/g, ' ').trim())
        .filter((s) => {
          const words = s.split(' ').filter(Boolean);
          return words.length >= 16 && words.length <= 32;
        })
    : [];

  if (valid.length === 0) {
    throw new Error('Model did not return valid friction sentences.');
  }

  setSetting('ai_sentence_pool', JSON.stringify(valid));
  setSetting('unlock_sentence', valid[0]);
  return valid;
}

export async function checkPurposeAlignment(
  statedPurpose: string,
  observedTitleOrQuery: string
): Promise<{ aligned: boolean; reason: string }> {
  const systemPrompt =
    'You are a strict focus-intent classifier. Return strict JSON only: {"aligned": boolean, "reason": string}. Mark aligned=false if the observed search/video clearly drifts away from the stated purpose.';
  const userPrompt = `Stated purpose: "${statedPurpose}"\nObserved navigation/title: "${observedTitleOrQuery}"`;

  const raw = await callByokModel(systemPrompt, userPrompt, true);
  const parsed = extractJsonObject<{ aligned?: boolean; reason?: string }>(raw);
  return {
    aligned: parsed.aligned !== false,
    reason: typeof parsed.reason === 'string' ? parsed.reason : 'Intent check complete.',
  };
}

export async function buildRulesFromNaturalLanguage(
  requestText: string,
  installedApps: InstalledAppInfo[]
): Promise<ProposedRuleDiff> {
  const compactApps = installedApps
    .slice(0, 120)
    .map((a) => `${a.label} (${a.packageName})`)
    .join('\n');

  const systemPrompt =
    'Map a user distraction-blocking request to exact Android package names from the provided installed list and clean domain/path URL rules. Return strict JSON only: {"packagesToBlock":[{"packageName":string,"label":string}],"urlPatternsToBlock":string[],"rationale":string}. Never invent package names not in the installed list.';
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
        .replace(/^www\./, '')
        .replace(/\/+$/, '')
    )
    .filter((u) => u.length >= 3 && u.includes('.'));

  return {
    packagesToBlock,
    urlPatternsToBlock,
    rationale: parsed.rationale?.trim() || 'Matched rules from your installed apps.',
  };
}

export async function repairSanitizerSelectors(
  site: 'instagram' | 'youtube',
  anonymizedDomSkeleton: string
): Promise<string> {
  const targetGoal =
    site === 'instagram'
      ? 'Hide the home post feed, Reels tab/links, Explore tab/links, and suggested posts while keeping Direct Messages (/direct/inbox/) and top Stories tray visible.'
      : 'Hide Home recommendation feed grid, Shorts shelves/tabs/links, and related/up-next videos below the player while keeping Search bar, search results, and active video player visible.';

  const systemPrompt =
    'You repair CSS selectors for a distraction-free WebView. Return strict JSON only: {"selectors": string[]}. Each entry must be a valid CSS selector string only.';
  const userPrompt = `Target site: ${site}\nGoal: ${targetGoal}\n\nAnonymized DOM skeleton:\n${anonymizedDomSkeleton.slice(
    0,
    6000
  )}`;

  const raw = await callByokModel(systemPrompt, userPrompt, true);
  const parsed = extractJsonObject<{ selectors?: unknown }>(raw);
  const safeSelectors = Array.isArray(parsed.selectors)
    ? parsed.selectors
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(
          (s) =>
            s.length > 0 &&
            s.length < 180 &&
            !/[<>`{};]|javascript:|expression\(/i.test(s)
        )
        .slice(0, 25)
    : [];

  if (safeSelectors.length === 0) {
    throw new Error('No safe CSS selectors returned.');
  }

  const cssBlock = `${safeSelectors.join(',\n')} {\n  display: none !important;\n}`;
  const { settings } = getGuardianSnapshot();
  const nextOverrides: SelectorOverrides = {
    ...settings.aiSelectorOverrides,
    ...(site === 'instagram'
      ? { instagramHideCss: cssBlock }
      : { youtubeHideCss: cssBlock }),
  };
  setSetting('ai_selector_overrides', JSON.stringify(nextOverrides));
  return cssBlock;
}

export async function generateDailyPatternMirror(
  events: InterceptEvent[],
  totalCount: number
): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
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
  const userPrompt = `Total intercepts today: ${totalCount}\nHourly breakdown:\n${summaryLines}\n\nWrite 2 concise sentences noting the peak window/app and one concrete schedule or mode adjustment.`;

  const text = await callByokModel(systemPrompt, userPrompt, false);
  const clean = text.replace(/\s+/g, ' ').trim();
  setSetting('ai_daily_mirror', JSON.stringify({ date: today, text: clean }));
  return clean;
}
