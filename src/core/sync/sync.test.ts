import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/core/db/db';
import { DEFAULT_SETTINGS, getSettings, normalizeSettings } from '@/core/db/settings';
import type { ReadingProgress, SavedQuote, SyncEnvelope } from '@/types';
import { applyMergeResult, loadLocalEnvelope } from './apply';
import {
  BACKUP_FILENAME,
  LAST_APPLIED_KEY,
  PREV_BACKUP_FILENAME,
  rotateBackup,
  restoreBackup,
  serializeBackup,
  type BackupStore,
} from './backup';
import { buildEnvelope, createEmptyEnvelope, parseEnvelope, serializeEnvelope } from './envelope';
import {
  envelopeFingerprint,
  liveQuotes,
  mergeEnvelopes,
  prepareForWrite,
  stableStringify,
} from './merge';

function progress(
  bookId: string,
  deviceId: string,
  updatedAt: number,
  extra: Partial<ReadingProgress> = {},
): ReadingProgress {
  return {
    bookId,
    chapterIndex: 1,
    blockId: 'b_002',
    percentage: 42,
    updatedAt,
    deviceId,
    ...extra,
  };
}

function quote(
  id: string,
  updatedAt: number,
  extra: Partial<SavedQuote> = {},
): SavedQuote {
  return {
    id,
    bookId: 'book_1',
    chapterIndex: 1,
    blockId: 'b_002',
    excerpt: 'Fragmento',
    createdAt: 1,
    updatedAt,
    ...extra,
  };
}

function envelope(
  deviceId: string,
  records: { progress?: ReadingProgress[]; quotes?: SavedQuote[] },
  updatedAt = 100,
): SyncEnvelope {
  const base = createEmptyEnvelope(deviceId, updatedAt);
  return {
    ...base,
    devices: { [deviceId]: updatedAt },
    progress: Object.fromEntries((records.progress ?? []).map((item) => [item.bookId, item])),
    quotes: Object.fromEntries((records.quotes ?? []).map((item) => [item.id, item])),
  };
}

function settingsEnvelope(deviceId: string, updatedAt: number, fontSize: number): SyncEnvelope {
  return buildEnvelope({
    deviceId,
    progress: [],
    quotes: [],
    books: [],
    settings: normalizeSettings({ ...DEFAULT_SETTINGS, fontSize }),
    updatedAt,
  });
}

class MemoryStore implements BackupStore {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe('sobre de sincronización', () => {
  it('round-trip export/import sin pérdida', () => {
    const original = envelope('dev_A', {
      progress: [progress('book_1', 'dev_A', 100)],
      quotes: [quote('q_1', 90)],
    });
    const restored = parseEnvelope(serializeEnvelope(original));
    expect(restored).toEqual(original);
  });

  it('round-trip conserva el segmentIndex numérico del progreso actual', () => {
    const original = envelope('dev_A', {
      progress: [{ ...progress('book_1', 'dev_A', 100), segmentIndex: 3 }],
    });
    const restored = parseEnvelope(serializeEnvelope(original));
    expect(restored.progress.book_1?.segmentIndex).toBe(3);
    expect(parseEnvelope(serializeEnvelope(original))).toEqual(original);
  });

  it('round-trip conserva las 3 preferencias v2 y admite un sobre sin settingsV2', () => {
    const original = settingsEnvelope('dev_A', 100, 20);
    original.settingsV2 = {
      updatedAt: 100,
      values: { readingMode: 'traditional', readingLayout: 'horizontal', wordsPerPage: 640 },
    };

    const restored = parseEnvelope(serializeEnvelope(original));
    expect(restored.settingsV2).toEqual(original.settingsV2);
    expect(restored.settings).toEqual(original.settings);

    const legacy: SyncEnvelope = { ...original };
    delete legacy.settingsV2;
    expect(parseEnvelope(serializeEnvelope(legacy))).toEqual(legacy);
  });

  it('rechaza settingsV2 con claves desconocidas o wordsPerPage fuera de rango', () => {
    const base = settingsEnvelope('dev_A', 100, 20);
    const badKey: SyncEnvelope = {
      ...base,
      settingsV2: {
        updatedAt: 100,
        values: {
          ...base.settingsV2!.values,
          wpm: 300,
        } as never,
      },
    };
    const badRange: SyncEnvelope = {
      ...base,
      settingsV2: {
        updatedAt: 100,
        values: { ...base.settingsV2!.values, wordsPerPage: 801 },
      },
    };

    expect(() => parseEnvelope(serializeEnvelope(badKey))).toThrow(/inválido/);
    expect(() => parseEnvelope(serializeEnvelope(badRange))).toThrow(/inválido/);
  });

  it('rechaza JSON inválido, versiones no soportadas y sobrees demasiado grandes', () => {
    expect(() => parseEnvelope('{')).toThrow(/JSON válido/);
    expect(() => parseEnvelope('{"schemaVersion":2}')).toThrow(/inválido|no soportada/);
    expect(() => parseEnvelope('x'.repeat(10 * 1024 * 1024 + 1))).toThrow(/demasiado grande/);
  });

  it('rechaza registros sin clave primaria o con fechas inválidas', () => {
    const broken = envelope('dev_A', { progress: [progress('book_1', 'dev_A', 100)] }, 100);
    broken.progress.book_1 = { ...progress('book_1', 'dev_A', 100), bookId: '' };
    expect(() => parseEnvelope(serializeEnvelope(broken))).toThrow(/inválido/);

    const badDate = envelope('dev_A', { quotes: [quote('q_1', 100)] }, 100);
    badDate.quotes.q_1 = { ...quote('q_1', 100), updatedAt: Number.NaN };
    expect(() => parseEnvelope(serializeEnvelope(badDate))).toThrow(/inválido/);

    const badRef = envelope('dev_A', {}, 100);
    badRef.libraryRefs = { book_1: { id: 'book_1', fileName: null as never, fileSize: 1, updatedAt: 100 } };
    expect(() => parseEnvelope(serializeEnvelope(badRef))).toThrow(/inválido/);
  });

  it('rechaza relojes de dispositivo no numéricos', () => {
    const broken = envelope('dev_A', {}, 100);
    broken.devices.dev_B = null as never;
    expect(() => parseEnvelope(serializeEnvelope(broken))).toThrow(/inválido/);
  });
});

describe('merge por registro', () => {
  it('A y B conservan su progreso y la cita sobrevive (escenario multi-dispositivo)', () => {
    const a = envelope('dev_A', { progress: [progress('book_1', 'dev_A', 100)] }, 100);
    const b = envelope(
      'dev_B',
      { progress: [progress('book_2', 'dev_B', 110)], quotes: [quote('q_1', 110)] },
      110,
    );

    const merged = mergeEnvelopes(a, b);
    expect(Object.keys(merged.envelope.progress).sort()).toEqual(['book_1', 'book_2']);
    expect(merged.envelope.progress.book_1).toEqual(progress('book_1', 'dev_A', 100));
    expect(merged.envelope.progress.book_2).toEqual(progress('book_2', 'dev_B', 110));
    expect(liveQuotes(merged.envelope)).toHaveLength(1);
    expect(merged.envelope.devices).toEqual({ dev_A: 100, dev_B: 110 });
    expect(merged.changed).toBe(true);
    // El contenido es conmutativo, sin importar el orden de llegada.
    expect(envelopeFingerprint(mergeEnvelopes(b, a).envelope)).toBe(
      envelopeFingerprint(merged.envelope),
    );
  });

  it('fusiona settingsV2 por LWW independiente del settings v1', () => {
    const local = settingsEnvelope('dev_A', 300, 20);
    local.settingsV2 = {
      updatedAt: 100,
      values: { readingMode: 'kinetic', readingLayout: 'scroll', wordsPerPage: 350 },
    };
    const remote = settingsEnvelope('dev_B', 100, 26);
    remote.settingsV2 = {
      updatedAt: 200,
      values: { readingMode: 'traditional', readingLayout: 'horizontal', wordsPerPage: 600 },
    };

    for (const merged of [mergeEnvelopes(local, remote), mergeEnvelopes(remote, local)]) {
      // v1: local gana (300 > 100); v2: remoto gana (200 > 100).
      expect(merged.envelope.settings?.values.fontSize).toBe(20);
      expect(merged.syncedSettingsV2).toEqual(remote.settingsV2?.values);
      expect(merged.envelope.settingsV2).toEqual(remote.settingsV2);
      expect(merged.changed).toBe(true);
    }

    const newerV1 = settingsEnvelope('dev_B', 500, 26);
    newerV1.settingsV2 = {
      updatedAt: 50,
      values: { readingMode: 'traditional', readingLayout: 'horizontal', wordsPerPage: 600 },
    };
    local.settingsV2 = {
      updatedAt: 400,
      values: { readingMode: 'kinetic', readingLayout: 'scroll', wordsPerPage: 350 },
    };
    for (const merged of [mergeEnvelopes(local, newerV1), mergeEnvelopes(newerV1, local)]) {
      expect(merged.envelope.settings?.values.fontSize).toBe(26);
      expect(merged.syncedSettingsV2).toEqual(local.settingsV2?.values);
    }
  });

  it('propaga un tombstone de cita', () => {
    const local = envelope('dev_A', { quotes: [quote('q_1', 100)] }, 100);
    const remote = envelope(
      'dev_B',
      { quotes: [quote('q_1', 200, { deletedAt: 200 })] },
      200,
    );

    const merged = mergeEnvelopes(local, remote);
    expect(merged.envelope.quotes.q_1?.deletedAt).toBe(200);
    expect(liveQuotes(merged.envelope)).toHaveLength(0);
  });

  it('desempata por deviceId lexicográfico cuando updatedAt coincide', () => {
    const low = envelope('dev_A', { progress: [progress('book_1', 'dev_A', 100)] }, 100);
    const high = envelope('dev_Z', { progress: [progress('book_1', 'dev_Z', 100)] }, 100);

    expect(mergeEnvelopes(low, high).envelope.progress.book_1.deviceId).toBe('dev_Z');
    expect(mergeEnvelopes(high, low).envelope.progress.book_1.deviceId).toBe('dev_Z');
  });

  it('a igual marca de tiempo conserva el estado explícito frente al porcentaje', () => {
    const finished = envelope(
      'dev_A',
      { progress: [progress('book_1', 'dev_A', 100, { status: 'finished' })] },
      100,
    );
    const partial = envelope(
      'dev_Z',
      { progress: [progress('book_1', 'dev_Z', 100, { percentage: 12 })] },
      100,
    );

    for (const merged of [mergeEnvelopes(finished, partial), mergeEnvelopes(partial, finished)]) {
      expect(merged.envelope.progress.book_1?.status).toBe('finished');
    }
  });

  it('a igual marca de tiempo gana la posición más avanzada', () => {
    const early = envelope(
      'dev_Z',
      { progress: [progress('book_1', 'dev_Z', 100, { blockId: 'a_001', percentage: 10 })] },
      100,
    );
    const late = envelope(
      'dev_A',
      { progress: [progress('book_1', 'dev_A', 100, { blockId: 'z_099', percentage: 80 })] },
      100,
    );

    for (const merged of [mergeEnvelopes(early, late), mergeEnvelopes(late, early)]) {
      expect(merged.envelope.progress.book_1?.percentage).toBe(80);
    }
  });

  it('un progreso reciente gana a un tombstone antiguo (marcar como leído sobrevive)', () => {
    const local = envelope('dev_A', { progress: [progress('book_1', 'dev_A', 300)] }, 300);
    const remote = envelope(
      'dev_B',
      { progress: [progress('book_1', 'dev_B', 100, { deletedAt: 200 })] },
      200,
    );

    for (const merged of [mergeEnvelopes(local, remote), mergeEnvelopes(remote, local)]) {
      expect(merged.envelope.progress.book_1?.updatedAt).toBe(300);
      expect(merged.envelope.progress.book_1?.deletedAt).toBeUndefined();
    }
  });

  it('un tombstone reciente gana a un progreso antiguo (marcar como no leído)', () => {
    const local = envelope('dev_A', { progress: [progress('book_1', 'dev_A', 100)] }, 100);
    const remote = envelope(
      'dev_B',
      { progress: [progress('book_1', 'dev_B', 100, { deletedAt: 250, updatedAt: 250 })] },
      250,
    );

    const merged = mergeEnvelopes(local, remote);
    expect(merged.envelope.progress.book_1?.deletedAt).toBe(250);
    expect(envelopeFingerprint(mergeEnvelopes(remote, local).envelope)).toBe(
      envelopeFingerprint(merged.envelope),
    );
  });

  it('no marca cambios si el remoto es idéntico', () => {
    const same = envelope('dev_A', { progress: [progress('book_1', 'dev_A', 100)] }, 100);
    expect(mergeEnvelopes(same, same).changed).toBe(false);
  });

  it('ordena las claves por code point, sin depender del idioma del dispositivo', () => {
    expect(stableStringify({ a: 1, Z: 2, Á: 3 })).toBe('{"Z":2,"a":1,"Á":3}');
    // `undefined` no debe convertirse en null: JSON.stringify lo omite.
    expect(stableStringify({ a: undefined, b: 1 })).toBe('{"b":1}');
  });

  it('prepara la escritura con el dispositivo actual sin retroceder timestamps', () => {
    const merged = envelope('dev_A', {}, 100);
    const written = prepareForWrite(merged, 'dev_B', 50);
    expect(written.originDeviceId).toBe('dev_B');
    expect(written.updatedAt).toBe(100);
    expect(written.devices.dev_A).toBe(100);
    expect(written.devices.dev_B).toBe(50);
  });
});

describe('backup rotativo', () => {
  it('conserva el backup anterior y restaura el más reciente', async () => {
    const store = new MemoryStore();
    await rotateBackup(store, envelope('dev_A', {}, 100), 100);
    await rotateBackup(store, envelope('dev_A', {}, 200), 200);

    expect(await restoreBackup(store)).toMatchObject({ savedAt: 200 });
    expect(parseBackupText(store.getItem(PREV_BACKUP_FILENAME)!).savedAt).toBe(100);
    expect(store.getItem(LAST_APPLIED_KEY)).toContain('"savedAt": 200');
  });

  it('cae al backup anterior si el principal está corrupto', async () => {
    const store = new MemoryStore();
    await rotateBackup(store, envelope('dev_A', {}, 100), 100);
    await rotateBackup(store, envelope('dev_A', {}, 200), 200);
    store.setItem(BACKUP_FILENAME, '{roto');
    expect(await restoreBackup(store)).toMatchObject({ savedAt: 100 });
  });

  it('serializa backups con el sobre anidado', () => {
    const text = serializeBackup(envelope('dev_A', {}, 10), 20);
    expect(JSON.parse(text)).toMatchObject({ savedAt: 20, envelope: { schemaVersion: 1 } });
  });
});

function parseBackupText(text: string): { savedAt: number } {
  return JSON.parse(text) as { savedAt: number };
}

describe('aplicación local del merge', () => {
  beforeEach(async () => {
    await db.progress.clear();
    await db.quotes.clear();
    await db.settings.clear();
  });

  it('persiste progreso y tombstones en una transacción', async () => {
    const remote = envelope(
      'dev_B',
      {
        progress: [progress('book_2', 'dev_B', 110)],
        quotes: [quote('q_1', 200, { deletedAt: 200 }), quote('q_2', 120)],
      },
      200,
    );
    const result = mergeEnvelopes(await loadLocalEnvelope('dev_A', 100), remote);
    await applyMergeResult(result);

    expect(await db.progress.get('book_2')).toMatchObject({ percentage: 42 });
    expect(await db.quotes.get('q_1')).toMatchObject({ deletedAt: 200 });
    expect(await db.quotes.get('q_2')).toMatchObject({ excerpt: 'Fragmento' });
  });

  it('aplica las preferencias v2 del sobre remoto', async () => {
    const local = await loadLocalEnvelope('dev_A', 100);
    const remote = settingsEnvelope('dev_B', 200, 20);
    remote.settingsV2 = {
      updatedAt: 200,
      values: { readingMode: 'traditional', readingLayout: 'horizontal', wordsPerPage: 700 },
    };

    await applyMergeResult(mergeEnvelopes(local, remote));

    expect(await getSettings()).toMatchObject({
      readingMode: 'traditional',
      readingLayout: 'horizontal',
      wordsPerPage: 700,
    });
  });

  it('descarta registros malformados antes de escribir en IndexedDB', async () => {
    const remote = {
      ...envelope('dev_B', {}, 200),
      progress: { roto: { bookId: '', updatedAt: 200 } },
      quotes: { rota: {} },
    } as unknown as SyncEnvelope;
    const result = mergeEnvelopes(await loadLocalEnvelope('dev_A', 100), remote);

    await expect(applyMergeResult(result)).resolves.toBeUndefined();
    expect(await db.progress.count()).toBe(0);
    expect(await db.quotes.count()).toBe(0);
  });
});
