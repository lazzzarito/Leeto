import { describe, expect, it } from 'vitest';
import type { LeetoBook, LeetoChapter, LeetoBlock } from '@/types';
import { buildPages, findPageIndexForBlock, hasRealPages } from './pages';

function makeBook(chapters: LeetoChapter[]): LeetoBook {
  return {
    id: 'sha256:pages',
    contentHash: 'sha256:pages',
    title: 'Libro de pruebas',
    author: 'Ana',
    fileName: 'libro.epub',
    fileSize: 1024,
    mimeType: 'application/epub+zip',
    chapters,
    totalWordCount: chapters.reduce(
      (total, chapter) =>
        total +
        chapter.blocks.reduce(
          (sum, block) => sum + (block.type === 'text' ? block.wordCount : 0),
          0,
        ),
      0,
    ),
    importedAt: 0,
    updatedAt: 0,
  };
}

const text = (id: string, wordCount: number, page?: number): LeetoBlock => ({
  id,
  type: 'text',
  content: `Bloque ${id}`,
  wordCount,
  ...(page === undefined ? {} : { page }),
});

const image = (id: string): LeetoBlock => ({ id, type: 'image', assetId: `asset_${id}` });

describe('buildPages', () => {
  it('agrupa por cambios de numeración real, ignorando huecos y cruces de capítulo', () => {
    const book = makeBook([
      {
        index: 0,
        title: 'Capítulo 1',
        blocks: [
          text('b_001', 1),
          text('b_002', 5, 7),
          image('b_003'),
          text('b_004', 5, 7),
          text('b_005', 5, 12),
        ],
      },
      {
        index: 1,
        title: 'Capítulo 2',
        blocks: [text('b_006', 5, 12), text('b_007', 5, 13)],
      },
    ]);

    expect(hasRealPages(book)).toBe(true);
    expect(buildPages(book)).toEqual([
      {
        number: 7,
        chapterIndex: 0,
        startBlockId: 'b_001',
        endBlockId: 'b_004',
        source: 'real',
      },
      {
        number: 12,
        chapterIndex: 0,
        startBlockId: 'b_005',
        endBlockId: 'b_006',
        source: 'real',
      },
      {
        number: 13,
        chapterIndex: 1,
        startBlockId: 'b_007',
        endBlockId: 'b_007',
        source: 'real',
      },
    ]);
  });

  it('estima páginas acumulando palabras y adjunta imágenes a la página actual', () => {
    const book = makeBook([
      {
        index: 0,
        title: 'Capítulo 1',
        blocks: [
          text('b_001', 2),
          text('b_002', 1),
          image('b_003'),
          text('b_004', 2),
          text('b_005', 1),
        ],
      },
    ]);

    expect(hasRealPages(book)).toBe(false);
    expect(buildPages(book, 3)).toEqual([
      {
        number: 1,
        chapterIndex: 0,
        startBlockId: 'b_001',
        endBlockId: 'b_003',
        source: 'estimated',
      },
      {
        number: 2,
        chapterIndex: 0,
        startBlockId: 'b_004',
        endBlockId: 'b_005',
        source: 'estimated',
      },
    ]);
  });

  it('da su propia página a un bloque más largo que el límite', () => {
    const book = makeBook([
      {
        index: 0,
        title: 'Capítulo 1',
        blocks: [text('b_001', 1), text('b_002', 6), text('b_003', 1)],
      },
    ]);

    expect(buildPages(book, 2).map((page) => [page.number, page.startBlockId, page.endBlockId])).toEqual([
      [1, 'b_001', 'b_001'],
      [2, 'b_002', 'b_002'],
      [3, 'b_003', 'b_003'],
    ]);
  });

  it('devuelve una página con las imágenes de un libro sin texto', () => {
    const book = makeBook([
      { index: 0, title: 'Láminas', blocks: [image('b_001'), image('b_002')] },
    ]);

    expect(buildPages(book, 10)).toEqual([
      {
        number: 1,
        chapterIndex: 0,
        startBlockId: 'b_001',
        endBlockId: 'b_002',
        source: 'estimated',
      },
    ]);
  });

  it('devuelve vacío para un libro sin capítulos o sin bloques', () => {
    expect(buildPages(makeBook([]))).toEqual([]);
    expect(buildPages(makeBook([{ index: 0, title: 'Vacío', blocks: [] }]))).toEqual([]);
  });
});

describe('findPageIndexForBlock', () => {
  const book = makeBook([
    {
      index: 0,
      title: 'Capítulo 1',
      blocks: [text('b_001', 2), text('b_002', 1), text('b_003', 1), text('b_004', 2)],
    },
  ]);
  const pages = buildPages(book, 3);

  it('localiza bloques intermedios y de los límites', () => {
    expect(pages.map((page) => [page.startBlockId, page.endBlockId])).toEqual([
      ['b_001', 'b_002'],
      ['b_003', 'b_004'],
    ]);
    expect(findPageIndexForBlock(pages, 'b_001')).toBe(0);
    expect(findPageIndexForBlock(pages, 'b_002')).toBe(0);
    expect(findPageIndexForBlock(pages, 'b_003')).toBe(1);
    expect(findPageIndexForBlock(pages, 'b_004')).toBe(1);
  });

  it('devuelve 0 cuando el bloque no está en ninguna página', () => {
    expect(findPageIndexForBlock(pages, 'desaparecido')).toBe(0);
    expect(findPageIndexForBlock([], 'b_001')).toBe(0);
  });
});
