import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, getSettings, normalizeSettings, updateSettings } from '@/core/db/settings';
import type { AppSettings, SyncEnvelope, SyncSettingsValues } from '@/types';
import { applyMergeResult, loadLocalEnvelope } from './apply';
import {
  ALLOWED_SYNC_SETTINGS_V2_KEYS,
  buildEnvelope,
  parseEnvelope,
  serializeEnvelope,
} from './envelope';
import { mergeEnvelopes } from './merge';
import {
  mergeSyncedSettings,
  mergeSyncedSettingsV2,
  pickSyncedSettings,
  pickSyncedSettingsV2,
} from './settingsSync';

const handle = { name: 'Libros' } as unknown as FileSystemDirectoryHandle;

function localSettings(): AppSettings {
  return normalizeSettings({
    ...DEFAULT_SETTINGS,
    deviceId: 'device-a',
    syncEnabled: true,
    syncProvider: 'local-folder',
    scanRoots: [{ id: 'root-1', name: 'Libros', addedAt: 100, handle }],
  });
}

describe('settingsSync', () => {
  it('conserva las marcas LWW locales al exportar en lugar de rellenarlas con ahora', () => {
    const settings = normalizeSettings({
      ...localSettings(),
      settingsUpdatedAt: 1000,
      settingsV2UpdatedAt: 2000,
    });

    const envelope = buildEnvelope({
      deviceId: 'device-a',
      progress: [],
      quotes: [],
      books: [],
      settings,
      updatedAt: 9_000,
    });

    expect(envelope.settings?.updatedAt).toBe(1000);
    expect(envelope.settingsV2?.updatedAt).toBe(2000);
    expect(envelope.settings?.values).not.toHaveProperty('settingsUpdatedAt');
    expect(envelope.settingsV2?.values).not.toHaveProperty('settingsV2UpdatedAt');
  });

  it('no reaviva la marca v2 al cambiar solo una preferencia v1', async () => {
    await updateSettings({ readingMode: 'traditional', readingLayout: 'horizontal' });
    const before = await getSettings();

    await updateSettings({ fontSize: 22 });
    const after = await getSettings();

    expect(after.settingsV2UpdatedAt).toBe(before.settingsV2UpdatedAt);
    expect(after.settingsUpdatedAt).toBeGreaterThanOrEqual(before.settingsUpdatedAt ?? 0);
  });

  it('restaura preferencias importadas aunque su marca sea antigua', async () => {
    await updateSettings({ fontSize: 30 });
    const local = await loadLocalEnvelope('device-a');
    const imported = buildEnvelope({
      deviceId: 'device-b',
      progress: [],
      quotes: [],
      books: [],
      settings: normalizeSettings({
        ...DEFAULT_SETTINGS,
        fontSize: 18,
        settingsUpdatedAt: (local.settings?.updatedAt ?? 0) + 1000,
        settingsV2UpdatedAt: (local.settingsV2?.updatedAt ?? 0) + 1000,
      }),
      updatedAt: 1,
    });

    await applyMergeResult(mergeEnvelopes(local, imported));

    expect((await getSettings()).fontSize).toBe(18);
  });

  it('serializa preferencias sin identidad, credenciales ni handles', () => {
    const values = pickSyncedSettings(localSettings());

    expect(values).not.toHaveProperty('deviceId');
    expect(values).not.toHaveProperty('syncEnabled');
    expect(values).not.toHaveProperty('syncProvider');
    expect(values.scanRoots?.[0]).not.toHaveProperty('handle');
    expect(values.scanRoots?.[0]?.name).toBe('Libros');
  });

  it('aplica preferencias remotas conservando el dispositivo y el acceso local', () => {
    const local = localSettings();
    const incoming = {
      ...pickSyncedSettings(local),
      fontSize: 26,
      readingTheme: 'sepia' as const,
      scanRoots: [
        { id: 'root-1', name: 'Libros (remoto)', addedAt: 100, bookCount: 5 },
        { id: 'root-2', name: 'Cómic', addedAt: 200, bookCount: 2 },
      ],
    };

    const merged = mergeSyncedSettings(local, incoming);

    expect(merged.fontSize).toBe(26);
    expect(merged.readingTheme).toBe('sepia');
    expect(merged).not.toHaveProperty('deviceId');
    expect(merged.scanRoots?.[0]?.handle).toBe(handle);
    expect(merged.scanRoots?.[0]?.name).toBe('Libros (remoto)');
    expect(merged.scanRoots?.[1]?.name).toBe('Cómic');
  });

  it('rechaza sobres con identidad, credenciales o handles en los ajustes', () => {
    const envelope = buildEnvelope({
      deviceId: 'device-a',
      progress: [],
      quotes: [],
      books: [],
      settings: localSettings(),
      updatedAt: 1,
    });
    expect(() => parseEnvelope(serializeEnvelope(envelope))).not.toThrow();

    const withDeviceId: SyncEnvelope = {
      ...envelope,
      settings: {
        ...envelope.settings!,
        values: {
          ...envelope.settings!.values,
          deviceId: 'device-b',
        } as unknown as SyncSettingsValues,
      },
    };
    expect(() => parseEnvelope(serializeEnvelope(withDeviceId))).toThrow('inválido');

    const withHandle: SyncEnvelope = {
      ...envelope,
      settings: {
        ...envelope.settings!,
        values: {
          ...envelope.settings!.values,
          scanRoots: [{ id: 'root-1', name: 'Libros', addedAt: 1, handle: {} }] as never,
        },
      },
    };
    expect(() => parseEnvelope(serializeEnvelope(withHandle))).toThrow('inválido');
  });

  it('round-trip de las 3 preferencias v2 sin contaminar el sobre v1', () => {
    const settings = normalizeSettings({
      ...localSettings(),
      readingMode: 'traditional',
      readingLayout: 'horizontal',
      wordsPerPage: 520,
    });
    const envelope = buildEnvelope({
      deviceId: 'device-a',
      progress: [],
      quotes: [],
      books: [],
      settings,
      updatedAt: 1,
    });

    expect(envelope.settingsV2).toEqual({
      updatedAt: 1,
      values: { readingMode: 'traditional', readingLayout: 'horizontal', wordsPerPage: 520 },
    });
    for (const key of ALLOWED_SYNC_SETTINGS_V2_KEYS) {
      expect(envelope.settings?.values).not.toHaveProperty(key);
    }

    const restored = parseEnvelope(serializeEnvelope(envelope));
    expect(restored.settingsV2).toEqual(envelope.settingsV2);
    expect(mergeSyncedSettingsV2(localSettings(), restored.settingsV2!.values)).toMatchObject(
      pickSyncedSettingsV2(settings),
    );
  });

  it('acepta un sobre antiguo sin settingsV2', () => {
    const legacy = buildEnvelope({
      deviceId: 'device-a',
      progress: [],
      quotes: [],
      books: [],
      settings: localSettings(),
      updatedAt: 1,
    });
    delete legacy.settingsV2;

    expect(() => parseEnvelope(serializeEnvelope(legacy))).not.toThrow();
    expect(parseEnvelope(serializeEnvelope(legacy)).settingsV2).toBeUndefined();
  });

  it('rechaza valores inválidos de settingsV2', () => {
    const base = buildEnvelope({
      deviceId: 'device-a',
      progress: [],
      quotes: [],
      books: [],
      settings: localSettings(),
      updatedAt: 1,
    });
    const invalidValues: Array<Record<string, unknown>> = [
      { readingMode: 'rapid' },
      { readingLayout: 'book' },
      { wordsPerPage: 149 },
      { wordsPerPage: 801 },
      { wordsPerPage: Number.NaN },
      { fontSize: 20 }, // clave del sobre v1, no permitida en v2
    ];

    for (const values of invalidValues) {
      const bad: SyncEnvelope = {
        ...base,
        settingsV2: {
          updatedAt: 1,
          values: { ...base.settingsV2!.values, ...values } as never,
        },
      };
      expect(() => parseEnvelope(serializeEnvelope(bad)), JSON.stringify(values)).toThrow(
        'inválido',
      );
    }

    const badShape: SyncEnvelope = {
      ...base,
      settingsV2: {
        updatedAt: 'ahora',
        values: base.settingsV2!.values,
      } as never,
    };
    expect(() => parseEnvelope(serializeEnvelope(badShape))).toThrow('inválido');
  });

  it('normaliza preferencias v2 remotas fuera de rango', () => {
    const merged = mergeSyncedSettingsV2(localSettings(), {
      readingMode: 'traditional',
      readingLayout: 'horizontal',
      wordsPerPage: 5_000,
    });

    expect(merged).toEqual({
      readingMode: 'traditional',
      readingLayout: 'horizontal',
      wordsPerPage: 800,
    });
  });

  it('traduce el layout pages de un sobre antiguo a horizontal', () => {
    const legacy = { readingMode: 'traditional', readingLayout: 'pages' as never };
    const base = buildEnvelope({
      deviceId: 'device-a',
      progress: [],
      quotes: [],
      books: [],
      settings: localSettings(),
      updatedAt: 1,
    });
    const old: SyncEnvelope = {
      ...base,
      settingsV2: {
        updatedAt: 1,
        values: { ...base.settingsV2!.values, ...legacy } as never,
      },
    };

    expect(() => parseEnvelope(serializeEnvelope(old))).not.toThrow();
    expect(mergeSyncedSettingsV2(localSettings(), old.settingsV2!.values).readingLayout).toBe(
      'horizontal',
    );
  });
});
