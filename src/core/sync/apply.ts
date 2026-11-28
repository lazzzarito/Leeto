import { getSettings, putSyncedSettings } from '@/core/db/settings';
import { db } from '@/core/db/db';
import type { AppSettings, SyncEnvelope } from '@/types';
import { buildEnvelope, isValidProgress, isValidQuote } from './envelope';
import { mergeEnvelopes, type MergeResult } from './merge';
import {
  mergeSyncedSettings,
  mergeSyncedSettingsV2,
  pickSyncedSettings,
  pickSyncedSettingsV2,
} from './settingsSync';

/** Estado local completo, serializado al sobre portable. */
export async function loadLocalEnvelope(deviceId: string, updatedAt = Date.now()): Promise<SyncEnvelope> {
  const [progress, quotes, books, settings] = await Promise.all([
    db.progress.toArray(),
    db.quotes.toArray(),
    db.books.toArray(),
    getSettings(),
  ]);
  return buildEnvelope({ deviceId, progress, quotes, books, settings, updatedAt });
}

/** Persiste el resultado del merge en una sola transacción (tombstones incluidos). */
export async function applyMergeResult(result: MergeResult): Promise<void> {
  const progress = result.progress.filter(isValidProgress);
  const quotes = result.quotes.filter(isValidQuote);
  await db.transaction('rw', db.progress, db.quotes, async () => {
    if (progress.length) await db.progress.bulkPut(progress);
    if (quotes.length) await db.quotes.bulkPut(quotes);
  });
  if (result.syncedSettings || result.syncedSettingsV2) {
    const current = await getSettings();
    const patch: Partial<AppSettings> = {
      ...(result.syncedSettings
        ? mergeSyncedSettings(current, result.syncedSettings)
        : {}),
      ...(result.syncedSettingsV2
        ? mergeSyncedSettingsV2(current, result.syncedSettingsV2)
        : {}),
      // La marca gana junto a sus valores: no reavivamos una preferencia
      // recién importada con la fecha local al exportar de nuevo.
      ...(result.envelope.settings?.updatedAt === undefined
        ? {}
        : { settingsUpdatedAt: result.envelope.settings.updatedAt }),
      ...(result.envelope.settingsV2?.updatedAt === undefined
        ? {}
        : { settingsV2UpdatedAt: result.envelope.settingsV2.updatedAt }),
    };
    const next = { ...current, ...patch };
    const unchanged =
      JSON.stringify(pickSyncedSettings(current)) === JSON.stringify(pickSyncedSettings(next)) &&
      JSON.stringify(pickSyncedSettingsV2(current)) ===
        JSON.stringify(pickSyncedSettingsV2(next)) &&
      current.settingsUpdatedAt === next.settingsUpdatedAt &&
      current.settingsV2UpdatedAt === next.settingsV2UpdatedAt;
    if (!unchanged) await putSyncedSettings(patch);
  }
}

/** Fusiona un sobre remoto con el estado local y persiste el resultado. */
export async function applyRemoteEnvelope(
  remote: SyncEnvelope,
  deviceId: string,
): Promise<MergeResult> {
  const local = await loadLocalEnvelope(deviceId);
  const result = mergeEnvelopes(local, remote);
  await applyMergeResult(result);
  return result;
}
