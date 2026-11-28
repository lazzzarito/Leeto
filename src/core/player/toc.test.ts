import { describe, expect, it } from 'vitest';
import type { LeetoChapter, TocEntry } from '@/types';
import { buildClips } from './state';
import {
  ensureToc,
  findActiveTocPath,
  findClipIndexForTocEntry,
  flattenToc,
} from './toc';

const chapters: LeetoChapter[] = [
  {
    index: 0,
    title: 'Capítulo 1',
    blocks: [
      { id: 'b_001', type: 'text', content: 'Uno dos tres', wordCount: 3 },
      { id: 'b_002', type: 'text', content: 'Cuatro cinco seis', wordCount: 3 },
    ],
  },
  {
    index: 1,
    title: 'Capítulo 2',
    blocks: [{ id: 'b_003', type: 'text', content: 'Siete ocho nueve', wordCount: 3 }],
  },
];

const nested: TocEntry[] = [
  {
    id: 'parte',
    title: 'Parte I',
    chapterIndex: 0,
    children: [
      {
        id: 'seccion',
        title: 'La sección',
        chapterIndex: 0,
        blockId: 'b_002',
        children: [
          { id: 'sub', title: 'Subsección', chapterIndex: 1, blockId: 'b_003', children: [] },
        ],
      },
    ],
  },
];

describe('ensureToc', () => {
  it('deriva un índice plano de los capítulos cuando no hay TOC guardado', () => {
    const toc = ensureToc({ chapters });

    expect(toc.map((entry) => [entry.title, entry.blockId])).toEqual([
      ['Capítulo 1', 'b_001'],
      ['Capítulo 2', 'b_003'],
    ]);
  });

  it('conserva la jerarquía y los destinos válidos', () => {
    expect(ensureToc({ chapters, toc: nested })).toEqual(nested);
  });

  it('descarta referencias rotas sin perder los descendientes válidos', () => {
    const toc = ensureToc({
      chapters,
      toc: [
        {
          id: 'roto',
          title: 'Fuera de rango',
          chapterIndex: 99,
          children: [nested[0]!.children[0]!],
        },
      ],
    });

    expect(flattenToc(toc).map((entry) => entry.id)).toEqual(['seccion', 'sub']);
  });

  it('añade capítulos que el TOC explícito no cubre', () => {
    const toc = ensureToc({
      chapters,
      toc: [{ id: 'solo', title: 'Solo capítulo 1', chapterIndex: 0, children: [] }],
    });

    expect(flattenToc(toc).map((entry) => entry.id)).toEqual(['solo', 'toc_chapter_1']);
  });

  it('deriva jerarquía de encabezados cuando el parser no entrega TOC', () => {
    const withHeadings: LeetoChapter[] = [
      {
        index: 0,
        title: 'Capítulo 1',
        blocks: [
          { id: 'h1', type: 'text', content: 'Inicio', wordCount: 1, heading: true, headingLevel: 1 },
          { id: 'h2', type: 'text', content: 'Detalle', wordCount: 1, heading: true, headingLevel: 2 },
          { id: 'h3', type: 'text', content: 'Más detalle', wordCount: 2, heading: true, headingLevel: 3 },
        ],
      },
    ];

    expect(ensureToc({ chapters: withHeadings })[0]?.children).toMatchObject([
      {
        id: 'toc_h_h1',
        children: [{ id: 'toc_h_h2', children: [{ id: 'toc_h_h3' }] }],
      },
    ]);
  });

  it('no repite ids derivados de capítulos', () => {
    const toc = ensureToc({
      chapters,
      toc: [{ id: 'toc_chapter_0', title: 'Uno', chapterIndex: 0, children: [] }],
    });

    expect(flattenToc(toc).map((entry) => entry.id)).toEqual([
      'toc_chapter_0',
      'toc_chapter_1',
    ]);
  });

  it('evita ids repetidos en entradas con el mismo id', () => {
    const toc = ensureToc({
      chapters,
      toc: [
        { id: 'igual', title: 'Uno', chapterIndex: 0, children: [] },
        { id: 'igual', title: 'Dos', chapterIndex: 1, children: [] },
      ],
    });

    expect(flattenToc(toc).map((entry) => entry.id)).toEqual(['igual', 'igual_2']);
  });
});

describe('resolución TOC ↔ reproductor', () => {
  const clips = buildClips(chapters);

  it('salta al subtítulo exacto de la entrada', () => {
    expect(findClipIndexForTocEntry(nested[0]!.children[0]!, clips)).toBe(1);
  });

  it('cae al primer subtítulo del capítulo si falta el bloque', () => {
    const entry: TocEntry = {
      id: 'sin-bloque',
      title: 'Sin bloque',
      chapterIndex: 1,
      blockId: 'desaparecido',
      children: [],
    };
    expect(findClipIndexForTocEntry(entry, clips)).toBe(2);
  });

  it('devuelve la ruta completa hasta la entrada activa', () => {
    const path = findActiveTocPath(nested, clips[2]);

    expect(path.map((entry) => entry.id)).toEqual(['parte', 'seccion', 'sub']);
  });

  it('devuelve la mejor ruta de capítulo cuando no hay coincidencia de bloque', () => {
    const path = findActiveTocPath(nested, clips[0]);

    expect(path.map((entry) => entry.id)).toEqual(['parte', 'seccion']);
  });

  it('no resalta una sección cuyo bloque todavía no se ha leído', () => {
    const path = findActiveTocPath(nested, clips[0], chapters);

    expect(path.map((entry) => entry.id)).toEqual(['parte']);
  });

  it('resalta la sección más profunda ya empezada', () => {
    const tree: TocEntry[] = [
      {
        id: 'raiz', title: 'Raíz', chapterIndex: 0, children: [
          { id: 'antes', title: 'Antes', chapterIndex: 0, blockId: 'b_001', children: [] },
          { id: 'despues', title: 'Después', chapterIndex: 0, blockId: 'b_002', children: [] },
        ],
      },
    ];

    expect(findActiveTocPath(tree, clips[0], chapters).map((entry) => entry.id)).toEqual([
      'raiz',
      'antes',
    ]);
  });

  it('elige el descendiente cuando padre e hijo apuntan al mismo bloque', () => {
    const shared: TocEntry[] = [
      {
        id: 'padre',
        title: 'Padre',
        chapterIndex: 1,
        blockId: 'b_003',
        children: [
          { id: 'hijo', title: 'Hijo', chapterIndex: 1, blockId: 'b_003', children: [] },
        ],
      },
    ];

    expect(findActiveTocPath(shared, clips[2]).map((entry) => entry.id)).toEqual([
      'padre',
      'hijo',
    ]);
  });
});
