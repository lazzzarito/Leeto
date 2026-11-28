import type {
  ReadingProgress,
  SavedQuote,
  SyncEnvelope,
  SyncSettingsV2Values,
  SyncSettingsValues,
} from '@/types';

type LibraryRef = NonNullable<SyncEnvelope['libraryRefs']>[string];

/** Orden por code point: no depende del idioma ni de la versión de ICU del dispositivo. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface MergeResult {
  envelope: SyncEnvelope;
  progress: ReadingProgress[];
  quotes: SavedQuote[];
  libraryRefs: Record<string, LibraryRef>;
  syncedSettings?: SyncSettingsValues;
  syncedSettingsV2?: SyncSettingsV2Values;
  /** true si el merge cambió algún registro respecto al sobre local. */
  changed: boolean;
}

/** Serialización estable para comparaciones deterministas. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    compareText(a, b),
  );
  const present = entries.filter(([, item]) => item !== undefined);
  return `{${present.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
}

/** Huella completa del sobre (incluye devices), útil para detectar cambios efectivos. */
export function envelopeFingerprint(envelope: SyncEnvelope): string {
  return stableStringify({
    devices: envelope.devices ?? {},
    progress: envelope.progress ?? {},
    quotes: envelope.quotes ?? {},
    libraryRefs: envelope.libraryRefs ?? {},
    settings: envelope.settings ?? {},
    settingsV2: envelope.settingsV2 ?? {},
  });
}

/** Huella de los registros; el sello de escritura (devices/updatedAt) no cuenta como cambio. */
export function recordsFingerprint(envelope: SyncEnvelope): string {
  return stableStringify({
    progress: envelope.progress ?? {},
    quotes: envelope.quotes ?? {},
    libraryRefs: envelope.libraryRefs ?? {},
    settings: envelope.settings ?? {},
    settingsV2: envelope.settingsV2 ?? {},
  });
}

function progressRank(item: ReadingProgress): number {
  if (item.deletedAt) return 1; // "No leído" es una acción explícita.
  if (item.status === 'finished') return 3;
  if (item.status === 'reading') return 2;
  if (item.status === 'unread') return 1;
  return 0;
}

function compareProgress(a: ReadingProgress, b: ReadingProgress): number {
  // Last-write-wins, como las citas: un tombstone antiguo no debe ganar a un
  // progreso reciente (ni impedir re-importar/restaurar un libro borrado).
  const aTime = Math.max(a.updatedAt, a.deletedAt ?? 0);
  const bTime = Math.max(b.updatedAt, b.deletedAt ?? 0);
  if (aTime !== bTime) return aTime - bTime;
  // Con la misma marca de tiempo, conserva la decisión más específica: un
  // "terminado" no debe perder contra un porcentaje sin estado del mismo ms.
  const rank = progressRank(a) - progressRank(b);
  if (rank !== 0) return rank;
  // Con el mismo milisegundo gana la posición más avanzada, no la que tenga
  // el blockId menor en orden alfabético.
  if (a.percentage !== b.percentage) return a.percentage - b.percentage;
  const content = compareText(stableStringify(a), stableStringify(b));
  if (content !== 0) return content;
  // Desempate determinista: el mismo par de registros siempre gana el mismo dispositivo.
  return compareText(a.deviceId, b.deviceId);
}

function compareQuotes(a: SavedQuote, b: SavedQuote): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
  // En empate gana el tombstone; después, comparación estable del contenido.
  const aDeleted = a.deletedAt ?? 0;
  const bDeleted = b.deletedAt ?? 0;
  if (aDeleted !== bDeleted) return aDeleted - bDeleted;
  return compareText(stableStringify(a), stableStringify(b));
}

function compareRefs(a: LibraryRef, b: LibraryRef): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
  return compareText(a.fileName, b.fileName);
}

/** Merge por registro: nunca reemplaza el sobre global. Conmutativo en su contenido. */
export function mergeEnvelopes(local: SyncEnvelope, remote: SyncEnvelope): MergeResult {
  const devices: Record<string, number> = { ...(local.devices ?? {}) };
  for (const [deviceId, lastSeenAt] of Object.entries(remote.devices ?? {})) {
    devices[deviceId] = Math.max(devices[deviceId] ?? 0, lastSeenAt);
  }

  const progressMap = new Map<string, ReadingProgress>();
  for (const item of Object.values(local.progress ?? {})) progressMap.set(item.bookId, item);
  for (const item of Object.values(remote.progress ?? {})) {
    const current = progressMap.get(item.bookId);
    if (!current || compareProgress(item, current) > 0) progressMap.set(item.bookId, item);
  }

  const quotesMap = new Map<string, SavedQuote>();
  for (const item of Object.values(local.quotes ?? {})) quotesMap.set(item.id, item);
  for (const item of Object.values(remote.quotes ?? {})) {
    const current = quotesMap.get(item.id);
    if (!current || compareQuotes(item, current) > 0) quotesMap.set(item.id, item);
  }

  const refsMap = new Map<string, LibraryRef>();
  for (const item of Object.values(local.libraryRefs ?? {})) refsMap.set(item.id, item);
  for (const item of Object.values(remote.libraryRefs ?? {})) {
    const current = refsMap.get(item.id);
    if (!current || compareRefs(item, current) > 0) refsMap.set(item.id, item);
  }

  const progress = [...progressMap.values()];
  const quotes = [...quotesMap.values()];
  const libraryRefs = Object.fromEntries(refsMap);
  const settings =
    (remote.settings?.updatedAt ?? 0) > (local.settings?.updatedAt ?? 0)
      ? remote.settings
      : local.settings;
  // LWW independiente: la fecha de `settings` (v1) no decide la de `settingsV2`.
  const settingsV2 =
    (remote.settingsV2?.updatedAt ?? 0) > (local.settingsV2?.updatedAt ?? 0)
      ? remote.settingsV2
      : local.settingsV2;
  const envelope: SyncEnvelope = {
    schemaVersion: 1,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    originDeviceId: local.originDeviceId,
    devices,
    progress: Object.fromEntries(progress.map((item) => [item.bookId, item])),
    quotes: Object.fromEntries(quotes.map((item) => [item.id, item])),
    libraryRefs,
    settings,
    settingsV2,
  };

  return {
    envelope,
    progress,
    quotes,
    libraryRefs,
    syncedSettings: settings?.values,
    syncedSettingsV2: settingsV2?.values,
    changed: recordsFingerprint(local) !== recordsFingerprint(envelope),
  };
}

/** Marca el sobre como emitido por este dispositivo antes de escribirlo. */
export function prepareForWrite(
  envelope: SyncEnvelope,
  deviceId: string,
  now = Date.now(),
): SyncEnvelope {
  return {
    ...envelope,
    updatedAt: Math.max(envelope.updatedAt, now),
    originDeviceId: deviceId,
    devices: { ...(envelope.devices ?? {}), [deviceId]: Math.max(envelope.devices?.[deviceId] ?? 0, now) },
  };
}

/** Solo citas vigentes (para inspección/tests); los tombstones se conservan en el sobre. */
export function liveQuotes(envelope: SyncEnvelope): SavedQuote[] {
  return Object.values(envelope.quotes ?? {}).filter((quote) => !quote.deletedAt);
}
