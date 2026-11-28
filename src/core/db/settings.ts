import { useLiveQuery } from 'dexie-react-hooks';
import { getOrCreateDeviceId } from '@/lib/ids';
import type {
  AppSettings,
  ReadingLayout,
  ReadingMode,
  ReadingTheme,
  ScanRoot,
} from '@/types';
import {
  ALLOWED_SYNC_SETTINGS_V2_KEYS,
  SYNC_SETTINGS_V1_KEYS,
} from '@/core/sync/syncSettingKeys';
import { db } from './db';

export function getInitialTheme(): ReadingTheme {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'oled';
  }
  return 'paper';
}

const VALID_THEMES = new Set<ReadingTheme>(['paper', 'sepia', 'graphite', 'oled']);
const VALID_READING_MODES = new Set<ReadingMode>(['kinetic', 'traditional']);
const VALID_READING_LAYOUTS = new Set<ReadingLayout>(['scroll', 'horizontal']);
const LEGACY_LAYOUT_MAP: Record<string, ReadingLayout> = { pages: 'horizontal' };
const LEGACY_THEME_MAP: Record<string, ReadingTheme> = { amber: 'sepia', eink: 'paper' };

function bounded(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

const bool = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

/** Normaliza registros antiguos o parciales antes de usarlos en la UI. */
export function normalizeSettings(stored?: Partial<AppSettings>): AppSettings {
  const merged = { ...DEFAULT_SETTINGS, ...stored, id: 'singleton' as const };
  const theme = LEGACY_THEME_MAP[merged.readingTheme] ?? merged.readingTheme;
  return {
    ...merged,
    deviceId: merged.deviceId || DEFAULT_SETTINGS.deviceId,
    readingTheme: VALID_THEMES.has(theme) ? theme : DEFAULT_SETTINGS.readingTheme,
    themeMode: merged.themeMode === 'manual' ? 'manual' : 'system',
    fontSize: bounded(merged.fontSize, 14, 32, DEFAULT_SETTINGS.fontSize),
    modernFontSize: bounded(merged.modernFontSize, 14, 32, DEFAULT_SETTINGS.modernFontSize),
    lineHeight: bounded(merged.lineHeight, 1.2, 2.2, DEFAULT_SETTINGS.lineHeight),
    wpm: bounded(merged.wpm, 60, 600, DEFAULT_SETTINGS.wpm),
    playbackSpeed: bounded(merged.playbackSpeed, 0.5, 2, DEFAULT_SETTINGS.playbackSpeed),
    focusDimIntensity: bounded(merged.focusDimIntensity, 0, 1, DEFAULT_SETTINGS.focusDimIntensity),
    imageDurationMs: bounded(merged.imageDurationMs, 1000, 30_000, DEFAULT_SETTINGS.imageDurationMs),
    kineticTextEnabled: bool(merged.kineticTextEnabled, DEFAULT_SETTINGS.kineticTextEnabled),
    readingMode: VALID_READING_MODES.has(merged.readingMode)
      ? merged.readingMode
      : DEFAULT_SETTINGS.readingMode,
    readingLayout: VALID_READING_LAYOUTS.has(merged.readingLayout)
      ? merged.readingLayout
      : VALID_READING_LAYOUTS.has(LEGACY_LAYOUT_MAP[merged.readingLayout] ?? '')
        ? LEGACY_LAYOUT_MAP[merged.readingLayout]
        : DEFAULT_SETTINGS.readingLayout,
    wordsPerPage: bounded(merged.wordsPerPage, 150, 800, DEFAULT_SETTINGS.wordsPerPage),
    ttsEnabled: bool(merged.ttsEnabled, DEFAULT_SETTINGS.ttsEnabled),
    syncEnabled: bool(merged.syncEnabled, DEFAULT_SETTINGS.syncEnabled),
    onboardingCompleted:
      typeof merged.onboardingCompleted === 'boolean'
        ? merged.onboardingCompleted
        : undefined,
    ttsVoiceURI:
      typeof merged.ttsVoiceURI === 'string' ? merged.ttsVoiceURI : undefined,
    scanRoots: Array.isArray(merged.scanRoots)
      ? merged.scanRoots
      : (DEFAULT_SETTINGS.scanRoots ?? []),
    reducedMotion:
      merged.reducedMotion === 'on' || merged.reducedMotion === 'off'
        ? merged.reducedMotion
        : 'system',
    settingsUpdatedAt:
      typeof merged.settingsUpdatedAt === 'number' && Number.isFinite(merged.settingsUpdatedAt)
        ? merged.settingsUpdatedAt
        : undefined,
    settingsV2UpdatedAt:
      typeof merged.settingsV2UpdatedAt === 'number' && Number.isFinite(merged.settingsV2UpdatedAt)
        ? merged.settingsV2UpdatedAt
        : undefined,
    // Las instalaciones que venían de WebDAV pasan a la carpeta local sin perder ajustes.
    syncProvider:
      merged.syncProvider === 'gdrive' ? 'gdrive' : 'local-folder',
  };
}

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'singleton',
  deviceId: getOrCreateDeviceId(),
  readingTheme: getInitialTheme(),
  themeMode: 'system',
  fontSize: 20,
  modernFontSize: 32,
  lineHeight: 1.7,
  wpm: 240,
  playbackSpeed: 1,
  kineticTextEnabled: true,
  readingMode: 'kinetic',
  readingLayout: 'scroll',
  wordsPerPage: 350,
  focusDimIntensity: 0.45,
  imageDurationMs: 6000,
  ttsEnabled: false,
  reducedMotion: 'system',
  syncEnabled: false,
  syncProvider: 'local-folder',
};

/** Devuelve los ajustes persistidos o, si no existen, los valores por defecto. */
export async function getSettings(): Promise<AppSettings> {
  return normalizeSettings(await db.settings.get('singleton'));
}

/** Crea el registro singleton si es la primera ejecución. */
export async function ensureSettings(): Promise<AppSettings> {
  const existing = await db.settings.get('singleton');
  if (!existing) await db.settings.put(DEFAULT_SETTINGS);
  return getSettings();
}

export async function updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getSettings();
  const changed = Object.keys(patch).filter(
    (key) =>
      JSON.stringify(current[key as keyof AppSettings]) !==
      JSON.stringify(patch[key as keyof AppSettings]),
  );
  const now = Date.now();
  const next: AppSettings = normalizeSettings({
    ...current,
    ...patch,
    ...(changed.some((key) => SYNC_SETTINGS_V1_KEYS.has(key))
      ? { settingsUpdatedAt: now }
      : {}),
    ...(changed.some((key) => ALLOWED_SYNC_SETTINGS_V2_KEYS.has(key))
      ? { settingsV2UpdatedAt: now }
      : {}),
  });
  await db.settings.put(next);
  return next;
}

/** Escribe preferencias ya fusionadas sin reavivar su marca LWW local. */
export async function putSyncedSettings(patch: Partial<AppSettings>): Promise<void> {
  const current = await getSettings();
  await db.settings.put({ ...current, ...patch });
}

export async function addScanRoot(root: ScanRoot): Promise<AppSettings> {
  const current = await getSettings();
  const roots = (current.scanRoots ?? []).filter((item) => item.id !== root.id);
  return updateSettings({ scanRoots: [...roots, root] });
}

export async function removeScanRoot(id: string): Promise<AppSettings> {
  const current = await getSettings();
  return updateSettings({
    scanRoots: (current.scanRoots ?? []).filter((root) => root.id !== id),
  });
}

/** Actualiza el resumen de una carpeta importada sin perder su handle local. */
export async function updateScanRoot(
  id: string,
  patch: Partial<Pick<ScanRoot, 'bookCount' | 'totalSize' | 'syncedAt' | 'origin'>>,
): Promise<AppSettings> {
  const current = await getSettings();
  return updateSettings({
    scanRoots: (current.scanRoots ?? []).map((root) =>
      root.id === id ? { ...root, ...patch } : root,
    ),
  });
}

/** Hook reactivo: devuelve defaults mientras Dexie carga el registro. */
export function useSettings(): AppSettings {
  const stored = useLiveQuery(() => db.settings.get('singleton'), [], undefined);
  return normalizeSettings(stored);
}

/** `true` cuando Dexie ya resolvió la lectura de ajustes (existan o no). */
export function useSettingsLoaded(): boolean {
  return (
    useLiveQuery(async () => (await db.settings.get('singleton')) ?? null, [], 'loading') !==
    'loading'
  );
}
