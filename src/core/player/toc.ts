import type { LeetoChapter, TocEntry } from '@/types';
import type { PlayerClip } from './state';

type TocSource = {
  chapters: LeetoChapter[];
  toc?: TocEntry[];
};

/** Capítulos derivados de los encabezados del documento, con su jerarquía h1..h6. */
function deriveChapterEntries(
  chapter: LeetoChapter,
  chapterId: string,
  headingId: (blockId: string) => string,
): TocEntry[] {
  const headings = chapter.blocks.filter(
    (block) => block.type === 'text' && block.heading === true,
  );
  const roots: TocEntry[] = [];
  const stack: Array<{ level: number; entry: TocEntry }> = [];

  for (const block of headings) {
    if (block.type !== 'text') continue;
    const level = Math.min(6, Math.max(1, block.headingLevel ?? 2));
    const entry: TocEntry = {
      id: headingId(block.id),
      title: block.content,
      chapterIndex: chapter.index,
      blockId: block.id,
      children: [],
    };
    while (stack.length > 0 && stack[stack.length - 1]!.level >= level) stack.pop();
    if (stack.length > 0) stack[stack.length - 1]!.entry.children.push(entry);
    else roots.push(entry);
    stack.push({ level, entry });
  }

  return [
    {
      id: chapterId,
      title: chapter.title,
      chapterIndex: chapter.index,
      ...(chapter.blocks[0] ? { blockId: chapter.blocks[0].id } : {}),
      children: roots,
    },
  ];
}

/**
 * Índice canónico del libro: conserva el TOC del parser, rellena los capítulos
 * que no cubre y (sin TOC) deriva la jerarquía de los encabezados.
 */
export function ensureToc(source: TocSource): TocEntry[] {
  const chapterByIndex = (index: number): LeetoChapter | undefined =>
    source.chapters.find((chapter) => chapter.index === index);
  const isValidChapter = (index: number): boolean =>
    Number.isInteger(index) && chapterByIndex(index) !== undefined;
  const usedIds = new Set<string>();

  const uniqueId = (candidate: string): string => {
    let id = candidate;
    let suffix = 2;
    while (usedIds.has(id)) id = `${candidate}_${suffix++}`;
    usedIds.add(id);
    return id;
  };

  const sanitize = (entries: TocEntry[] | undefined): TocEntry[] => {
    if (!Array.isArray(entries)) return [];
    return entries.flatMap((entry, index) => {
      if (!entry || typeof entry !== 'object') return [];
      const children = sanitize(entry.children);
      if (!isValidChapter(entry.chapterIndex)) return children;

      const chapter = chapterByIndex(entry.chapterIndex)!;
      const blockIds = new Set(chapter.blocks.map((block) => block.id));
      return [
        {
          id: uniqueId(entry.id || `toc_${index}`),
          title: entry.title || `Capítulo ${entry.chapterIndex + 1}`,
          chapterIndex: entry.chapterIndex,
          ...(entry.blockId && blockIds.has(entry.blockId) ? { blockId: entry.blockId } : {}),
          children,
        },
      ];
    });
  };

  const derived = (chapter: LeetoChapter, position: number): TocEntry[] =>
    deriveChapterEntries(
      chapter,
      uniqueId(`toc_chapter_${position}`),
      (blockId) => uniqueId(`toc_h_${blockId}`),
    );

  const explicit = sanitize(source.toc);
  if (explicit.length === 0) {
    return source.chapters.flatMap((chapter, index) => derived(chapter, index));
  }

  const covered = new Set(
    explicit.flatMap((entry) => flattenToc([entry]).map((item) => item.chapterIndex)),
  );
  const missing = source.chapters.flatMap((chapter, index) =>
    covered.has(chapter.index) ? [] : derived(chapter, index),
  );
  return [...explicit, ...missing];
}

/** Clip donde empieza una entrada, con degradación segura al capítulo siguiente. */
export function findClipIndexForTocEntry(entry: TocEntry, clips: PlayerClip[]): number {
  const exact = clips.findIndex(
    (clip) =>
      clip.chapterIndex === entry.chapterIndex &&
      (!entry.blockId || clip.block.id === entry.blockId),
  );
  if (exact >= 0) return exact;

  const later = clips.findIndex((clip) => clip.chapterIndex >= entry.chapterIndex);
  return later >= 0 ? later : 0;
}

interface Match {
  path: TocEntry[];
  score: number;
}

/**
 * Ruta desde la raíz hasta la entrada más específica que contiene el clip
 * activo. Con `chapters`, el fallback de capítulo solo marca secciones ya
 * empezadas, nunca una que todavía no se ha leído.
 */
export function findActiveTocPath(
  entries: TocEntry[],
  clip?: PlayerClip,
  chapters?: LeetoChapter[],
): TocEntry[] {
  if (!clip) return [];

  const order = new Map<string, number>();
  chapters?.forEach((chapter) => {
    chapter.blocks.forEach((block, index) => order.set(block.id, index));
  });
  const activeOrder = order.get(clip.block.id) ?? Number.POSITIVE_INFINITY;

  const walk = (nodes: TocEntry[], trail: TocEntry[], depth: number): Match | undefined => {
    let best: Match | undefined;
    const consider = (candidate: Match | undefined) => {
      if (candidate && (!best || candidate.score > best.score)) best = candidate;
    };

    for (const entry of nodes) {
      const path = [...trail, entry];
      const exact = entry.blockId === clip.block.id && entry.chapterIndex === clip.chapterIndex;
      if (exact) consider({ path, score: 1000 + depth * 10 });
      consider(walk(entry.children, path, depth + 1));
      if (entry.chapterIndex === clip.chapterIndex && !exact) {
        const started =
          !chapters ||
          !entry.blockId ||
          (order.get(entry.blockId) ?? Number.POSITIVE_INFINITY) <= activeOrder;
        if (started) consider({ path, score: 100 + depth });
      }
    }
    return best;
  };

  return walk(entries, [], 0)?.path ?? [];
}

export function flattenToc(entries: TocEntry[]): TocEntry[] {
  return entries.flatMap((entry) => [entry, ...flattenToc(entry.children)]);
}
