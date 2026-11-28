import { describe, expect, it } from 'vitest';
import { splitIntoSegments } from './segment';
import { VOICE_WORD_ATTRIBUTE, voiceMarkup, voiceWordIndex } from './voiceMarkup';

function markedWords(html: string): HTMLElement[] {
  const host = document.createElement('div');
  host.innerHTML = voiceMarkup(html);
  return Array.from(host.querySelectorAll<HTMLElement>(`[${VOICE_WORD_ATTRIBUTE}]`));
}

describe('voiceMarkup', () => {
  it('numera las palabras conservando el texto y el HTML', () => {
    const html = '<p>Hola <em>mundo</em> cruel.</p><p>Otra frase.</p>';
    expect(markedWords(html).map((element) => element.textContent)).toEqual([
      'Hola',
      'mundo',
      'cruel.',
      'Otra',
      'frase.',
    ]);
    expect(voiceMarkup(html)).toContain('<em>');
  });

  it('considera una sola palabra aunque esté partida por etiquetas', () => {
    const marked = markedWords('<p>El <i>pre</i>fijo funciona.</p>');
    expect(marked).toHaveLength(4);
    expect(marked[1]?.getAttribute(VOICE_WORD_ATTRIBUTE)).toBe('1');
    expect(marked[2]?.getAttribute(VOICE_WORD_ATTRIBUTE)).toBe('1');
    expect(marked[3]?.getAttribute(VOICE_WORD_ATTRIBUTE)).toBe('2');
  });

  it('devuelve el contenido tal cual si no hay texto', () => {
    expect(voiceMarkup('')).toBe('');
  });
});

describe('voiceWordIndex', () => {
  it('suma las palabras de los fragmentos anteriores', () => {
    const content = Array.from({ length: 60 }, (_, index) => `p${index}`).join(' ');
    const segments = splitIntoSegments(content);
    const offset = segments.slice(0, 2).reduce((total, part) => total + part.split(/\s+/).length, 0);
    expect(voiceWordIndex(content, 2, 3)).toBe(offset + 3);
  });
});
