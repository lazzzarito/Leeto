import type { ParseResult } from '@/core/parsers/types';
import type { LeetoBook, ReadingProgress, StoredAsset } from '@/types';
import { db } from './db';
import { booksRepo } from './repositories';
import { getSettings } from './settings';

export async function isDuplicate(contentHash: string): Promise<boolean> {
  return Boolean(await booksRepo.get(contentHash));
}

/** Persiste libro, assets y progreso inicial en una sola transacción. */
export async function persistParseResult(result: ParseResult): Promise<LeetoBook> {
  const settings = await getSettings();
  const now = Date.now();
  const volumeNumber = result.volumeNumber;
  const existingBook = await booksRepo.get(result.contentHash);

  const book: LeetoBook = {
    id: result.contentHash,
    contentHash: result.contentHash,
    title: result.title,
    author: result.author,
    ...(result.language ? { language: result.language } : {}),
    ...(result.coverAssetId ? { coverAssetId: result.coverAssetId } : {}),
    fileName: result.fileName,
    fileSize: result.fileSize,
    mimeType: result.mimeType,
    ...(result.saga ? { saga: result.saga } : {}),
    ...(typeof volumeNumber === 'number' && Number.isFinite(volumeNumber) ? { volumeNumber } : {}),
    chapters: result.chapters,
    ...(result.toc ? { toc: result.toc } : {}),
    ...(result.readingCss ? { readingCss: result.readingCss } : {}),
    stylesRefreshedAt: now,
    totalWordCount: result.totalWordCount,
    // La reimportación conserva lo que pertenece al usuario, no al archivo.
    ...(existingBook?.favorite ? { favorite: true } : {}),
    importedAt: existingBook?.importedAt ?? now,
    updatedAt: now,
  };

  const assets: StoredAsset[] = result.assets.map((asset) => ({
    id: asset.id,
    bookId: book.id,
    kind: asset.kind,
    mimeType: asset.mimeType,
    blob: new Blob([asset.bytes], { type: asset.mimeType }),
    ...(asset.width ? { width: asset.width } : {}),
    ...(asset.height ? { height: asset.height } : {}),
    createdAt: now,
  }));

  const firstBlockId = result.chapters[0]?.blocks[0]?.id ?? '';
  const progress: ReadingProgress | undefined = firstBlockId
    ? {
        bookId: book.id,
        chapterIndex: 0,
        blockId: firstBlockId,
        percentage: 0,
        updatedAt: now,
        deviceId: settings.deviceId,
      }
    : undefined;

  await db.transaction('rw', db.books, db.assets, db.progress, async () => {
    await db.books.put(book);
    // Los ids de assets son nuevos en cada parseo: borrar los anteriores evita
    // duplicar blobs en IndexedDB cada vez que se reimporta un libro.
    await db.assets.where('bookId').equals(book.id).delete();
    if (assets.length > 0) await db.assets.bulkPut(assets);
    const existing = await db.progress.get(book.id);
    if (!existing) {
      // Un libro sin bloques no puede tener un progreso válido para el sync.
      if (progress) await db.progress.put(progress);
    } else {
      const chapter = result.chapters.find((item) => item.index === existing.chapterIndex);
      const blockExists = chapter?.blocks.some((block) => block.id === existing.blockId);
      const fallbackChapter = chapter ?? result.chapters[0];
      const fallbackBlockId = blockExists
        ? existing.blockId
        : (fallbackChapter?.blocks[0]?.id ?? firstBlockId);
      const restored: ReadingProgress = {
        ...existing,
        chapterIndex: blockExists ? existing.chapterIndex : (fallbackChapter?.index ?? 0),
        blockId: fallbackBlockId,
        deletedAt: undefined,
        updatedAt: Math.max(now, existing.updatedAt),
      };
      // Reimportar tras borrar recupera el progreso en lugar de revivir el tombstone.
      if (!existing.deletedAt && blockExists) {
        restored.updatedAt = existing.updatedAt;
        restored.deletedAt = existing.deletedAt;
      }
      await db.progress.put(restored);
    }
  });

  return book;
}
