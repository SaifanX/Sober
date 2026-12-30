import * as SecureStore from 'expo-secure-store';
import {
  getGuardianSnapshot,
  setSetting,
  SelectorOverrides,
} from '../db/database';
import {
  InstalledAppInfo,
  InterceptEvent,
} from '../../modules/guardian-blocker';

const API_KEY_STORAGE_KEY = 'sober_byok_api_key';

export type AiProvider = 'gemini' | 'openai';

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
  const provider = settings.aiProvider;
  const model =
    settings.aiModel ||
    (provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini');

  if (provider === 'gemini') {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: userPrompt }],
          },
        ],
        generationConfig: {
          temperature: expectJson ? 0.2 : 0.6,
          ...(expectJson ? { responseMimeType: 'application/json' } : {}),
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

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: expectJson ? 0.2 : 0.6,
      ...(expectJson ? { response_format: { type: 'json_object' } } : {}),
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenAI API ${response.status}: ${errText.slice(0, 140)}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('Empty OpenAI response.');
  return text;
}

function extractJsonObject<T>(raw: string): T {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

/**
 * 1. Pre-caches 12 context-aware 20-26 word unlock sentences into SQLite
 * so the native 0ms overlay stays completely offline while defeating muscle memory.
 */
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
    'You write anti-impulse typing gate sentences for a distraction blocker app named Sober. Return strict JSON: {"sentences": string[]}.';
  const userPrompt = [
    `Generate 12 distinct plain-ASCII sentences (no quotes, no emojis, no newlines, 20 to 26 words each).`,
    `Context: session="${focusLabel}", time="${timeOfDay}".`,
    `Each sentence must calmly confront the urge to open a blocked app right now and affirm staying focused on "${focusLabel}".`,
    `Vary sentence openings and punctuation (only standard letters, spaces, commas, and periods) so muscle memory cannot memorize one pattern.`,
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

/**
 * 2. Silent Drift Guard for Clean YouTube:
 * Checks whether the current search/video URL or title aligns with the user's stated intent.
 */
export async function checkPurposeAlignment(
  statedPurpose: string,
  observedTitleOrQuery: string
): Promise<{ aligned: boolean; reason: string }> {
  const systemPrompt =
    'You are a strict focus-intent classifier. Return strict JSON: {"aligned": boolean, "reason": string}. Only mark aligned=false if the observed search/video clearly drifts away from the stated purpose into entertainment, gaming, memes, drama, or unrelated rabbit holes.';
  const userPrompt = `Stated purpose: "${statedPurpose}"\nObserved navigation/title: "${observedTitleOrQuery}"`;

  const raw = await callByokModel(systemPrompt, userPrompt, true);
  const parsed = extractJsonObject<{ aligned?: boolean; reason?: string }>(raw);
  return {
    aligned: parsed.aligned !== false,
    reason: typeof parsed.reason === 'string' ? parsed.reason : 'Intent check complete.',
  };
}

/**
 * 3. Natural-language rule builder for RulesScreen:
 * Maps plain English requests against actually installed packages + URL rules.
 */
export async function buildRulesFromNaturalLanguage(
  requestText: string,
  installedApps: InstalledAppInfo[]
): Promise<ProposedRuleDiff> {
  const compactApps = installedApps
    .slice(0, 120)
    .map((a) => `${a.label} (${a.packageName})`)
    .join('\n');

  const systemPrompt =
    'You map a user distraction-blocking request to exact Android package names from the provided installed list and clean domain/path URL rules. Return strict JSON: {"packagesToBlock":[{"packageName":string,"label":string}],"urlPatternsToBlock":string[],"rationale":string}. Never invent package names not present in the installed list.';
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

/**
 * 4. Self-Healing Sanitizer Selector Repair:
 * Accepts an anonymized DOM tag/role/aria/href skeleton and produces strict display:none CSS.
 */
export async function repairSanitizerSelectors(
  site: 'instagram' | 'youtube',
  anonymizedDomSkeleton: string
): Promise<string> {
  const targetGoal =
    site === 'instagram'
      ? 'Hide the home post feed, Reels tab/links, Explore tab/links, and suggested posts while keeping Direct Messages (/direct/inbox/) and top Stories tray visible.'
      : 'Hide Home recommendation feed grid, Shorts shelves/tabs/links, and related/up-next videos below the player while keeping Search bar, search results, and active video player visible.';

  const systemPrompt =
    'You repair CSS selectors for a distraction-free WebView. Return strict JSON: {"selectors": string[]}. Each entry must be a valid CSS selector string only (no braces, no HTML, no JavaScript).';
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

/**
 * 5. 2-Sentence Daily Pattern Mirror:
 * Summarizes today's local intercept timestamps/targets into 2 crisp lines.
 */
export async function generateDailyPatternMirror(
  events: InterceptEvent[],
  totalCount: number
): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  if (totalCount === 0 || events.length === 0) {
    const emptyText =
      'Zero distraction intercepts logged today. Your boundary holds clean.';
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
    'You write a razor-sharp 2-sentence behavioral observation for Sober, a minimalist distraction blocker. No emojis, no bullet points, no fluff, max 42 words total.';
  const userPrompt = `Total intercepts today: ${totalCount}\nHourly breakdown:\n${summaryLines}\n\nWrite 2 concise sentences noting the peak vulnerability window/app and one concrete schedule or mode adjustment.`;

  const text = await callByokModel(systemPrompt, userPrompt, false);
  const clean = text.replace(/\s+/g, ' ').trim();
  setSetting('ai_daily_mirror', JSON.stringify({ date: today, text: clean }));
  return clean;
}
