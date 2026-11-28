import type { LeetoBlock, LeetoBook } from '@/types';

/** Una página de lectura: real (del libro) o estimada por palabras. */
export interface BookPage {
  number: number;
  chapterIndex: number;
  startBlockId: string;
  endBlockId: string;
  source: 'real' | 'estimated';
}

interface LocatedBlock {
  block: LeetoBlock;
  chapterIndex: number;
}

function realPage(block: LeetoBlock): number | undefined {
  if (block.type !== 'text' || typeof block.page !== 'number' || !Number.isFinite(block.page)) {
    return undefined;
  }
  return block.page;
}

/** True cuando algún bloque de texto trae numeración de página del documento de origen. */
export function hasRealPages(book: LeetoBook): boolean {
  return book.chapters.some((chapter) => chapter.blocks.some((block) => realPage(block) !== undefined));
}

/**
 * Compara ids de bloques con criterio natural (`b_9` < `b_10`), ya que los ids
 * generados por el parser son secuenciales y delimitan cada página.
 */
function compareBlockIds(left: string, right: string): number {
  const a = left.match(/\d+|\D+/g) ?? [];
  const b = right.match(/\d+|\D+/g) ?? [];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const first = a[index] ?? '';
    const second = b[index] ?? '';
    const numeric = /^\d+$/.test(first) && /^\d+$/.test(second);
    if (numeric) {
      const difference = Number(first) - Number(second);
      if (difference !== 0) return difference;
    } else if (first !== second) {
      return first < second ? -1 : 1;
    }
  }
  return 0;
}

function createBookPage(
  number: number,
  item: LocatedBlock,
  source: BookPage['source'],
): BookPage {
  return {
    number,
    chapterIndex: item.chapterIndex,
    startBlockId: item.block.id,
    endBlockId: item.block.id,
    source,
  };
}

/** Índice de la página que contiene un bloque; 0 si no pertenece a ninguna. */
export function findPageIndexForBlock(pages: BookPage[], blockId: string): number {
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index]!;
    if (
      compareBlockIds(blockId, page.startBlockId) >= 0 &&
      compareBlockIds(blockId, page.endBlockId) <= 0
    ) {
      return index;
    }
  }
  return 0;
}

/**
 * Agrupa los bloques del libro en páginas. Si el libro trae páginas reales se
 * agrupan por cambios de numeración (los huecos no cuentan); si no, se acumulan
 * palabras hasta `wordsPerPage`. Las imágenes no suman palabras y se adjuntan a
 * la página en curso.
 */
export function buildPages(book: LeetoBook, wordsPerPage = 350): BookPage[] {
  const located: LocatedBlock[] = book.chapters.flatMap((chapter) =>
    chapter.blocks.map((block) => ({ block, chapterIndex: chapter.index })),
  );
  if (located.length === 0) return [];

  const pages: BookPage[] = [];
  let current: { page: BookPage; realNumber?: number; words: number } | undefined;

  const start = (item: LocatedBlock, number: number, source: BookPage['source'], realNumber?: number) => {
    const page = createBookPage(number, item, source);
    pages.push(page);
    current = { page, words: 0, ...(realNumber !== undefined ? { realNumber } : {}) };
  };
  const add = (item: LocatedBlock, words: number) => {
    if (!current) start(item, 1, 'estimated');
    current!.page.endBlockId = item.block.id;
    current!.words += words;
  };

  if (hasRealPages(book)) {
    for (let index = 0; index < located.length; index += 1) {
      const item = located[index]!;
      const number = realPage(item.block);
      if (number !== undefined) {
        if (current?.realNumber !== number) start(item, number, 'real', number);
      } else if (!current) {
        // Los bloques previos al primer marcador se adscriben a esa primera página.
        const upcoming = located
          .slice(index)
          .map((entry) => realPage(entry.block))
          .find((value) => value !== undefined);
        start(item, upcoming ?? 1, 'real', upcoming);
      }
      add(item, 0);
    }
    return pages;
  }

  const limit = Number.isFinite(wordsPerPage) ? Math.max(1, Math.floor(wordsPerPage)) : 350;
  for (const item of located) {
    const words = item.block.type === 'text' ? Math.max(0, item.block.wordCount || 0) : 0;
    if (
      words > 0 &&
      current &&
      (current.words >= limit || (current.words > 0 && words > limit))
    ) {
      current = undefined;
    }
    if (!current) start(item, pages.length + 1, 'estimated');
    add(item, words);
  }
  return pages;
}
