import * as SQLite from 'expo-sqlite';
import {
  FrictionMode,
  syncConfig,
} from '../../modules/guardian-blocker';

export const DEFAULT_UNLOCK_SENTENCE =
  'I choose long term clarity over short term distraction and commit to finishing what I started';

export type AiProvider = 'gemini' | 'openai' | 'openai_compatible';

export interface BlockedPackageRule {
  packageName: string;
  label: string;
  enabled: boolean;
}

export interface BlockedUrlRule {
  pattern: string;
  enabled: boolean;
}

export interface SelectorOverrides {
  instagramHideCss?: string;
  youtubeHideCss?: string;
}

export interface DailyMirrorCache {
  date: string;
  text: string;
}

export interface GuardianSettings {
  blockUnmappedBrowsers: boolean;
  strictMode: boolean;
  frictionMode: FrictionMode;
  unlockSentence: string;
  focusEndEpochMs: number;
  focusLabel: string;
  aiSentencePool: string[];
  aiSelectorOverrides: SelectorOverrides;
  aiDailyMirror: DailyMirrorCache | null;
  aiProvider: AiProvider;
  aiBaseUrl: string;
  aiModel: string;
  onboardingSeen: boolean;
}

export interface GuardianStateSnapshot {
  packages: BlockedPackageRule[];
  urls: BlockedUrlRule[];
  settings: GuardianSettings;
}

const DEFAULT_PACKAGES: Array<{ packageName: string; label: string }> = [
  { packageName: 'com.instagram.android', label: 'Instagram' },
  { packageName: 'com.google.android.youtube', label: 'YouTube' },
];

const DEFAULT_URLS: string[] = [
  'instagram.com/reels',
  'instagram.com/explore',
  'youtube.com/shorts',
  'm.youtube.com/shorts',
];

let dbInstance: SQLite.SQLiteDatabase | null = null;
let initialized = false;

function getDb(): SQLite.SQLiteDatabase {
  if (!dbInstance) {
    dbInstance = SQLite.openDatabaseSync('sober.db');
  }
  return dbInstance;
}

export function initDatabase(): void {
  if (initialized) return;
  const db = getDb();

  db.execSync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS blocked_packages (
      package_name TEXT PRIMARY KEY NOT NULL,
      label TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS blocked_urls (
      pattern TEXT PRIMARY KEY NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);

  const seededRow = db.getFirstSync<{ value: string }>(
    'SELECT value FROM app_settings WHERE key = ?',
    ['seeded_v1']
  );

  if (!seededRow) {
    db.withTransactionSync(() => {
      for (const pkg of DEFAULT_PACKAGES) {
        db.runSync(
          'INSERT OR IGNORE INTO blocked_packages (package_name, label, enabled) VALUES (?, ?, 1)',
          [pkg.packageName, pkg.label]
        );
      }
      for (const url of DEFAULT_URLS) {
        db.runSync(
          'INSERT OR IGNORE INTO blocked_urls (pattern, enabled) VALUES (?, 1)',
          [url]
        );
      }
      const defaults: Array<[string, string]> = [
        ['block_unmapped_browsers', '1'],
        ['strict_mode', '0'],
        ['friction_mode', 'friction'],
        ['unlock_sentence', DEFAULT_UNLOCK_SENTENCE],
        ['focus_end_epoch_ms', '0'],
        ['focus_label', 'Deep Focus'],
        ['ai_sentence_pool', '[]'],
        ['ai_selector_overrides', '{}'],
        ['ai_daily_mirror', 'null'],
        ['ai_provider', 'gemini'],
        ['ai_base_url', 'https://generativelanguage.googleapis.com/v1beta'],
        ['ai_model', 'gemini-2.5-flash'],
        ['onboarding_seen', '0'],
        ['seeded_v1', '1'],
      ];
      for (const [k, v] of defaults) {
        db.runSync(
          'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)',
          [k, v]
        );
      }
    });
  }

  initialized = true;
}

export function normalizeUrlPattern(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '');
}

function getSettingMap(): Record<string, string> {
  initDatabase();
  const rows = getDb().getAllSync<{ key: string; value: string }>(
    'SELECT key, value FROM app_settings'
  );
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

function parseJsonSafe<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getGuardianSnapshot(): GuardianStateSnapshot {
  initDatabase();
  const db = getDb();

  const packageRows = db.getAllSync<{
    package_name: string;
    label: string;
    enabled: number;
  }>('SELECT package_name, label, enabled FROM blocked_packages ORDER BY label COLLATE NOCASE ASC');

  const urlRows = db.getAllSync<{ pattern: string; enabled: number }>(
    'SELECT pattern, enabled FROM blocked_urls ORDER BY pattern COLLATE NOCASE ASC'
  );

  const settingsMap = getSettingMap();

  const frictionMode: FrictionMode =
    settingsMap.friction_mode === 'hard_lock' ? 'hard_lock' : 'friction';

  const aiProvider: AiProvider =
    settingsMap.ai_provider === 'openai_compatible'
      ? 'openai_compatible'
      : settingsMap.ai_provider === 'openai'
        ? 'openai'
        : 'gemini';

  const defaultBaseUrl =
    aiProvider === 'gemini'
      ? 'https://generativelanguage.googleapis.com/v1beta'
      : 'https://api.openai.com/v1';

  const settings: GuardianSettings = {
    blockUnmappedBrowsers: settingsMap.block_unmapped_browsers !== '0',
    strictMode: settingsMap.strict_mode === '1',
    frictionMode,
    unlockSentence: settingsMap.unlock_sentence?.trim() || DEFAULT_UNLOCK_SENTENCE,
    focusEndEpochMs: Number(settingsMap.focus_end_epoch_ms || '0') || 0,
    focusLabel: settingsMap.focus_label?.trim() || 'Deep Focus',
    aiSentencePool: parseJsonSafe<string[]>(settingsMap.ai_sentence_pool, []),
    aiSelectorOverrides: parseJsonSafe<SelectorOverrides>(
      settingsMap.ai_selector_overrides,
      {}
    ),
    aiDailyMirror: parseJsonSafe<DailyMirrorCache | null>(
      settingsMap.ai_daily_mirror,
      null
    ),
    aiProvider,
    aiBaseUrl: settingsMap.ai_base_url?.trim() || defaultBaseUrl,
    aiModel: settingsMap.ai_model?.trim() || 'gemini-2.5-flash',
    onboardingSeen: settingsMap.onboarding_seen === '1',
  };

  return {
    packages: packageRows.map((row) => ({
      packageName: row.package_name,
      label: row.label,
      enabled: row.enabled === 1,
    })),
    urls: urlRows.map((row) => ({
      pattern: row.pattern,
      enabled: row.enabled === 1,
    })),
    settings,
  };
}

export function setSetting(key: string, value: string): void {
  initDatabase();
  getDb().runSync(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value]
  );
  syncDatabaseToNative();
}

export function upsertBlockedPackage(
  packageName: string,
  label: string,
  enabled: boolean
): void {
  initDatabase();
  getDb().runSync(
    `INSERT INTO blocked_packages (package_name, label, enabled)
     VALUES (?, ?, ?)
     ON CONFLICT(package_name) DO UPDATE SET label = excluded.label, enabled = excluded.enabled`,
    [packageName.trim(), label.trim() || packageName.trim(), enabled ? 1 : 0]
  );
  syncDatabaseToNative();
}

export function upsertBlockedUrl(rawPattern: string, enabled = true): boolean {
  const pattern = normalizeUrlPattern(rawPattern);
  if (!pattern) return false;
  initDatabase();
  getDb().runSync(
    `INSERT INTO blocked_urls (pattern, enabled)
     VALUES (?, ?)
     ON CONFLICT(pattern) DO UPDATE SET enabled = excluded.enabled`,
    [pattern, enabled ? 1 : 0]
  );
  syncDatabaseToNative();
  return true;
}

export function removeBlockedUrl(pattern: string): void {
  initDatabase();
  getDb().runSync('DELETE FROM blocked_urls WHERE pattern = ?', [pattern]);
  syncDatabaseToNative();
}

export function rotateSentenceFromPool(): string | null {
  const snapshot = getGuardianSnapshot();
  const pool = snapshot.settings.aiSentencePool;
  if (pool.length === 0) return null;
  const [nextSentence, ...rest] = pool;
  const rotated = [...rest, nextSentence];
  const db = getDb();
  db.withTransactionSync(() => {
    db.runSync(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['unlock_sentence', nextSentence]
    );
    db.runSync(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['ai_sentence_pool', JSON.stringify(rotated)]
    );
  });
  syncDatabaseToNative();
  return nextSentence;
}

export function syncDatabaseToNative(): GuardianStateSnapshot {
  const snapshot = getGuardianSnapshot();
  const activePackages = snapshot.packages
    .filter((p) => p.enabled)
    .map((p) => p.packageName);
  const activeUrls = snapshot.urls
    .filter((u) => u.enabled)
    .map((u) => u.pattern);

  syncConfig(
    activePackages,
    activeUrls,
    snapshot.settings.blockUnmappedBrowsers,
    snapshot.settings.strictMode,
    snapshot.settings.frictionMode,
    snapshot.settings.unlockSentence,
    snapshot.settings.focusEndEpochMs
  );

  return snapshot;
}
