import * as SQLite from 'expo-sqlite';
import {
  FocusScheduleRule,
  FrictionMode,
  getFocusEndEpochMs,
  ShortPlatformKey,
  syncConfig,
} from '../../modules/guardian-blocker';

export const DEFAULT_UNLOCK_SENTENCE =
  'I am choosing my real priorities over autopilot scrolling right now';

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
  dailyUnlockCap: number;
  blockedShortPlatforms: ShortPlatformKey[];
  dailyLimits: Record<string, number>;
  schedules: FocusScheduleRule[];
  aiSentencePool: string[];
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
];

const DEFAULT_SHORT_PLATFORMS: ShortPlatformKey[] = [
  'ig_reels',
  'ig_explore',
  'yt_shorts',
];

const DEFAULT_SCHEDULES: FocusScheduleRule[] = [
  {
    id: 'night_winddown',
    label: 'Night Wind-Down',
    startMinutes: 23 * 60,
    endMinutes: 7 * 60,
    daysMask: 127,
    enabled: false,
  },
  {
    id: 'morning_focus',
    label: 'Morning Deep Work',
    startMinutes: 9 * 60,
    endMinutes: 12 * 60,
    daysMask: 62,
    enabled: false,
  },
];

let dbInstance: SQLite.SQLiteDatabase | null = null;
let initialized = false;
let cachedSnapshot: GuardianStateSnapshot | null = null;

function getDb(): SQLite.SQLiteDatabase {
  if (!dbInstance) {
    dbInstance = SQLite.openDatabaseSync('sober.db');
  }
  return dbInstance;
}

export function normalizePhrase(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  return collapsed || DEFAULT_UNLOCK_SENTENCE;
}

export function normalizeUrlPattern(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^(www\.|m\.|mobile\.)/, '')
    .replace(/\/+$/, '');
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
        ['friction_mode', 'hold_10s'],
        ['unlock_sentence', DEFAULT_UNLOCK_SENTENCE],
        ['focus_end_epoch_ms', '0'],
        ['focus_label', 'Deep Focus'],
        ['daily_unlock_cap', '0'],
        ['blocked_short_platforms', JSON.stringify(DEFAULT_SHORT_PLATFORMS)],
        ['daily_limits_map', '{}'],
        ['focus_schedules', JSON.stringify(DEFAULT_SCHEDULES)],
        ['ai_sentence_pool', '[]'],
        ['ai_daily_mirror', 'null'],
        ['ai_provider', 'gemini'],
        ['ai_base_url', 'https://generativelanguage.googleapis.com/v1beta'],
        ['ai_model', 'gemini-3.5-flash-lite'],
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

export function invalidateSnapshotCache(): void {
  cachedSnapshot = null;
}

export function getGuardianSnapshot(): GuardianStateSnapshot {
  if (cachedSnapshot) {
    return cachedSnapshot;
  }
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
    settingsMap.friction_mode === 'hard_lock'
      ? 'hard_lock'
      : settingsMap.friction_mode === 'friction'
        ? 'friction'
        : 'hold_10s';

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

  const storedModel = settingsMap.ai_model?.trim();
  const resolvedModel =
    !storedModel || storedModel === 'gemini-2.5-flash'
      ? 'gemini-3.5-flash-lite'
      : storedModel;

  const settings: GuardianSettings = {
    blockUnmappedBrowsers: settingsMap.block_unmapped_browsers !== '0',
    strictMode: settingsMap.strict_mode === '1',
    frictionMode,
    unlockSentence: normalizePhrase(
      settingsMap.unlock_sentence || DEFAULT_UNLOCK_SENTENCE
    ),
    focusEndEpochMs: Number(settingsMap.focus_end_epoch_ms || '0') || 0,
    focusLabel: settingsMap.focus_label?.trim() || 'Deep Focus',
    dailyUnlockCap: Math.max(0, Number(settingsMap.daily_unlock_cap || '0') || 0),
    blockedShortPlatforms: parseJsonSafe<ShortPlatformKey[]>(
      settingsMap.blocked_short_platforms,
      DEFAULT_SHORT_PLATFORMS
    ),
    dailyLimits: parseJsonSafe<Record<string, number>>(
      settingsMap.daily_limits_map,
      {}
    ),
    schedules: parseJsonSafe<FocusScheduleRule[]>(
      settingsMap.focus_schedules,
      DEFAULT_SCHEDULES
    ),
    aiSentencePool: parseJsonSafe<string[]>(settingsMap.ai_sentence_pool, []),
    aiDailyMirror: parseJsonSafe<DailyMirrorCache | null>(
      settingsMap.ai_daily_mirror,
      null
    ),
    aiProvider,
    aiBaseUrl: settingsMap.ai_base_url?.trim() || defaultBaseUrl,
    aiModel: resolvedModel,
    onboardingSeen: settingsMap.onboarding_seen === '1',
  };

  cachedSnapshot = {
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

  return cachedSnapshot;
}

export function setSetting(key: string, value: string): void {
  initDatabase();
  const normalizedVal =
    key === 'unlock_sentence' ? normalizePhrase(value) : value;

  if (key !== 'focus_end_epoch_ms') {
    pullQuickTileFocusState();
  }

  getDb().runSync(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, normalizedVal]
  );
  invalidateSnapshotCache();
  syncDatabaseToNative();
}

export function toggleShortPlatform(
  key: ShortPlatformKey,
  enabled: boolean
): void {
  const current = getGuardianSnapshot().settings.blockedShortPlatforms;
  const nextSet = new Set(current);
  if (enabled) {
    nextSet.add(key);
  } else {
    nextSet.delete(key);
  }
  setSetting('blocked_short_platforms', JSON.stringify(Array.from(nextSet)));
}

export function setAppDailyLimit(packageName: string, limitMinutes: number): void {
  const current = { ...getGuardianSnapshot().settings.dailyLimits };
  if (limitMinutes > 0) {
    current[packageName] = limitMinutes;
  } else {
    delete current[packageName];
  }
  setSetting('daily_limits_map', JSON.stringify(current));
}

export function saveSchedules(schedules: FocusScheduleRule[]): void {
  setSetting('focus_schedules', JSON.stringify(schedules));
}

export function upsertBlockedPackage(
  packageName: string,
  label: string,
  enabled: boolean
): void {
  initDatabase();
  pullQuickTileFocusState();
  getDb().runSync(
    `INSERT INTO blocked_packages (package_name, label, enabled)
     VALUES (?, ?, ?)
     ON CONFLICT(package_name) DO UPDATE SET label = excluded.label, enabled = excluded.enabled`,
    [packageName.trim(), label.trim() || packageName.trim(), enabled ? 1 : 0]
  );
  invalidateSnapshotCache();
  syncDatabaseToNative();
}

export function bulkSetBlockedPackages(
  apps: Array<{ packageName: string; label: string }>,
  enabled: boolean
): void {
  if (apps.length === 0) return;
  initDatabase();
  pullQuickTileFocusState();
  const db = getDb();
  db.withTransactionSync(() => {
    for (const app of apps) {
      db.runSync(
        `INSERT INTO blocked_packages (package_name, label, enabled)
         VALUES (?, ?, ?)
         ON CONFLICT(package_name) DO UPDATE SET label = excluded.label, enabled = excluded.enabled`,
        [app.packageName.trim(), app.label.trim() || app.packageName.trim(), enabled ? 1 : 0]
      );
    }
  });
  invalidateSnapshotCache();
  syncDatabaseToNative();
}

export function applySocialShieldPreset(
  mode: 'surgical' | 'full_lock'
): void {
  initDatabase();
  pullQuickTileFocusState();
  const db = getDb();
  const fullBlockEnabled = mode === 'full_lock' ? 1 : 0;

  db.withTransactionSync(() => {
    db.runSync(
      `INSERT INTO blocked_packages (package_name, label, enabled)
       VALUES (?, ?, ?)
       ON CONFLICT(package_name) DO UPDATE SET label = excluded.label, enabled = excluded.enabled`,
      ['com.instagram.android', 'Instagram', fullBlockEnabled]
    );
    db.runSync(
      `INSERT INTO blocked_packages (package_name, label, enabled)
       VALUES (?, ?, ?)
       ON CONFLICT(package_name) DO UPDATE SET label = excluded.label, enabled = excluded.enabled`,
      ['com.google.android.youtube', 'YouTube', fullBlockEnabled]
    );

    if (mode === 'surgical') {
      const snap = getGuardianSnapshot();
      const mergedShorts = Array.from(
        new Set<ShortPlatformKey>([
          ...snap.settings.blockedShortPlatforms,
          'ig_reels',
          'ig_explore',
          'yt_shorts',
        ])
      );
      db.runSync(
        'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        ['blocked_short_platforms', JSON.stringify(mergedShorts)]
      );
      for (const pattern of DEFAULT_URLS) {
        db.runSync(
          'INSERT INTO blocked_urls (pattern, enabled) VALUES (?, 1) ON CONFLICT(pattern) DO UPDATE SET enabled = 1',
          [pattern]
        );
      }
    }
  });

  invalidateSnapshotCache();
  syncDatabaseToNative();
}

export function upsertBlockedUrl(rawPattern: string, enabled = true): boolean {
  const pattern = normalizeUrlPattern(rawPattern);
  if (!pattern) return false;
  initDatabase();
  pullQuickTileFocusState();
  getDb().runSync(
    `INSERT INTO blocked_urls (pattern, enabled)
     VALUES (?, ?)
     ON CONFLICT(pattern) DO UPDATE SET enabled = excluded.enabled`,
    [pattern, enabled ? 1 : 0]
  );
  invalidateSnapshotCache();
  syncDatabaseToNative();
  return true;
}

export function removeBlockedUrl(pattern: string): void {
  initDatabase();
  pullQuickTileFocusState();
  getDb().runSync('DELETE FROM blocked_urls WHERE pattern = ?', [pattern]);
  invalidateSnapshotCache();
  syncDatabaseToNative();
}

export function rotateSentenceFromPool(): string | null {
  const snapshot = getGuardianSnapshot();
  const pool = snapshot.settings.aiSentencePool;
  if (pool.length === 0) return null;
  const [nextSentence, ...rest] = pool;
  const rotated = [...rest, nextSentence];
  const db = getDb();
  pullQuickTileFocusState();
  db.withTransactionSync(() => {
    db.runSync(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['unlock_sentence', normalizePhrase(nextSentence)]
    );
    db.runSync(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['ai_sentence_pool', JSON.stringify(rotated)]
    );
  });
  invalidateSnapshotCache();
  syncDatabaseToNative();
  return nextSentence;
}

export function exportRulesBackupJson(): string {
  const snap = getGuardianSnapshot();
  return JSON.stringify(
    {
      version: 1,
      packages: snap.packages,
      urls: snap.urls,
      frictionMode: snap.settings.frictionMode,
      unlockSentence: snap.settings.unlockSentence,
      dailyUnlockCap: snap.settings.dailyUnlockCap,
      blockUnmappedBrowsers: snap.settings.blockUnmappedBrowsers,
      blockedShortPlatforms: snap.settings.blockedShortPlatforms,
      dailyLimits: snap.settings.dailyLimits,
      schedules: snap.settings.schedules,
    },
    null,
    2
  );
}

export function importRulesBackupJson(rawJson: string): void {
  const parsed = JSON.parse(rawJson) as {
    packages?: BlockedPackageRule[];
    urls?: BlockedUrlRule[];
    frictionMode?: FrictionMode;
    unlockSentence?: string;
    dailyUnlockCap?: number;
    blockUnmappedBrowsers?: boolean;
    blockedShortPlatforms?: ShortPlatformKey[];
    dailyLimits?: Record<string, number>;
    schedules?: FocusScheduleRule[];
  };
  initDatabase();
  const db = getDb();
  pullQuickTileFocusState();

  db.withTransactionSync(() => {
    if (Array.isArray(parsed.packages)) {
      db.runSync('DELETE FROM blocked_packages');
      for (const p of parsed.packages) {
        if (typeof p?.packageName === 'string' && p.packageName.trim()) {
          db.runSync(
            'INSERT OR REPLACE INTO blocked_packages (package_name, label, enabled) VALUES (?, ?, ?)',
            [p.packageName.trim(), (p.label || p.packageName).trim(), p.enabled ? 1 : 0]
          );
        }
      }
    }
    if (Array.isArray(parsed.urls)) {
      db.runSync('DELETE FROM blocked_urls');
      for (const u of parsed.urls) {
        const clean = typeof u?.pattern === 'string' ? normalizeUrlPattern(u.pattern) : '';
        if (clean) {
          db.runSync(
            'INSERT OR REPLACE INTO blocked_urls (pattern, enabled) VALUES (?, ?)',
            [clean, u.enabled ? 1 : 0]
          );
        }
      }
    }
    const updates: Array<[string, string]> = [];
    if (parsed.frictionMode) updates.push(['friction_mode', parsed.frictionMode]);
    if (typeof parsed.unlockSentence === 'string') {
      updates.push(['unlock_sentence', normalizePhrase(parsed.unlockSentence)]);
    }
    if (typeof parsed.dailyUnlockCap === 'number') {
      updates.push(['daily_unlock_cap', String(Math.max(0, parsed.dailyUnlockCap))]);
    }
    if (typeof parsed.blockUnmappedBrowsers === 'boolean') {
      updates.push([
        'block_unmapped_browsers',
        parsed.blockUnmappedBrowsers ? '1' : '0',
      ]);
    }
    if (Array.isArray(parsed.blockedShortPlatforms)) {
      updates.push([
        'blocked_short_platforms',
        JSON.stringify(parsed.blockedShortPlatforms),
      ]);
    }
    if (parsed.dailyLimits && typeof parsed.dailyLimits === 'object') {
      updates.push(['daily_limits_map', JSON.stringify(parsed.dailyLimits)]);
    }
    if (Array.isArray(parsed.schedules)) {
      updates.push(['focus_schedules', JSON.stringify(parsed.schedules)]);
    }
    for (const [k, v] of updates) {
      db.runSync(
        'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [k, v]
      );
    }
  });

  invalidateSnapshotCache();
  syncDatabaseToNative();
}

export function pullQuickTileFocusState(): void {
  const nativeEndMs = getFocusEndEpochMs();
  const snap = getGuardianSnapshot();
  if (nativeEndMs !== snap.settings.focusEndEpochMs) {
    initDatabase();
    getDb().runSync(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['focus_end_epoch_ms', String(nativeEndMs)]
    );
    invalidateSnapshotCache();
  }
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
    snapshot.settings.blockedShortPlatforms,
    JSON.stringify(snapshot.settings.dailyLimits),
    JSON.stringify(snapshot.settings.schedules),
    JSON.stringify(snapshot.settings.aiSentencePool),
    snapshot.settings.blockUnmappedBrowsers,
    snapshot.settings.strictMode,
    snapshot.settings.frictionMode,
    snapshot.settings.unlockSentence,
    snapshot.settings.focusEndEpochMs,
    snapshot.settings.dailyUnlockCap
  );

  return snapshot;
}
