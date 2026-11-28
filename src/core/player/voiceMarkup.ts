import { splitIntoSegments } from './segment';

/** Atributo que identifica cada palabra del libro en el DOM del lector clásico. */
export const VOICE_WORD_ATTRIBUTE = 'data-voice-word';

interface WordRange {
  start: number;
  end: number;
  index: number;
}

interface TextNodeRef {
  node: Text;
  start: number;
  end: number;
}

/**
 * Numera las palabras del HTML del libro sin alterar su estructura: los spans
 * heredan el CSS original y una palabra partida por `<em>` sigue siendo una
 * sola palabra para la voz.
 */
export function voiceMarkup(html: string): string {
  if (typeof DOMParser === 'undefined' || !html) return html;
  const document = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = document.body.firstElementChild;
  if (!root) return html;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: TextNodeRef[] = [];
  const parts: string[] = [];
  let cursor = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const value = node.nodeValue ?? '';
    nodes.push({ node, start: cursor, end: cursor + value.length });
    parts.push(value);
    cursor += value.length;
  }
  if (nodes.length === 0) return html;

  const combined = parts.join('');
  const ranges: WordRange[] = [];
  for (const match of combined.matchAll(/\S+/g)) {
    ranges.push({
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      index: ranges.length,
    });
  }
  if (ranges.length === 0) return html;

  for (const { node, start, end } of nodes) {
    const value = node.nodeValue ?? '';
    if (!value) continue;
    const fragment = document.createDocumentFragment();
    let local = 0;
    for (const range of ranges) {
      if (range.end <= start || range.start >= end) continue;
      const from = Math.max(range.start, start) - start;
      const to = Math.min(range.end, end) - start;
      if (from > local) fragment.appendChild(document.createTextNode(value.slice(local, from)));
      const span = document.createElement('span');
      span.className = 'kinetic-word';
      span.setAttribute(VOICE_WORD_ATTRIBUTE, String(range.index));
      span.textContent = value.slice(from, to);
      fragment.appendChild(span);
      local = to;
    }
    if (local < value.length) fragment.appendChild(document.createTextNode(value.slice(local)));
    node.parentNode?.replaceChild(fragment, node);
  }

  return root.innerHTML;
}

/** Índice de la palabra dentro del bloque que corresponde al clip y palabra activos. */
export function voiceWordIndex(content: string, segmentIndex: number, wordIndex: number): number {
  const segments = splitIntoSegments(content);
  let offset = 0;
  for (let index = 0; index < segmentIndex && index < segments.length; index += 1) {
    offset += segments[index]!.split(/\s+/).filter(Boolean).length;
  }
  return offset + Math.max(0, wordIndex);
}
