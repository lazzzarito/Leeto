import { describe, expect, it } from 'vitest';
import type { LeetoChapter } from '@/types';
import { shouldInjectChapterTitle } from './TraditionalReader';

const chapter = (title: string, contents: string[]): LeetoChapter => ({
  index: 0,
  title,
  blocks: contents.map((content, index) => ({
    id: `b_${index}`,
    type: 'text',
    content,
    wordCount: 1,
  })),
});

describe('shouldInjectChapterTitle', () => {
  it('no añade marcadores de posición del parser', () => {
    expect(shouldInjectChapterTitle(chapter('Capítulo 2', ['Texto de la contraportada']))).toBe(
      false,
    );
  });

  it('no duplica un encabezado posterior con otra capitalidad', () => {
    expect(
      shouldInjectChapterTitle(chapter('Prefacio', ['Viñeta', 'PREFACIO', 'Veo el universo'])),
    ).toBe(false);
  });

  it('reconoce títulos compuestos por varios encabezados del libro', () => {
    expect(
      shouldInjectChapterTitle(
        chapter('1. Más allá de los sentidos', ['1', 'MÁS ALLÁ DE LOS SENTIDOS', 'Texto']),
      ),
    ).toBe(false);
  });

  it('sí añade el título cuando el capítulo no trae encabezados', () => {
    expect(shouldInjectChapterTitle(chapter('Cubierta', ['Texto sin encabezado']))).toBe(true);
  });
});
