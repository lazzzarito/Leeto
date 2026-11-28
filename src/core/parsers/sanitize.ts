/**
 * Saneamiento para contenido de libros importados. Conserva el marcado
 * semántico y el CSS del EPUB sin permitir scripts, peticiones externas ni
 * estilos que escapen del área de lectura. Se ejecuta siempre en el hilo
 * principal (DOMParser no existe en el worker).
 */

const ALLOWED_TAGS = new Set([
  'p', 'div', 'span', 'section', 'article', 'em', 'i', 'strong', 'b', 'u', 's',
  'small', 'big', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl',
  'dt', 'dd', 'blockquote', 'q', 'cite', 'code', 'pre', 'sup', 'sub', 'mark',
  'br', 'hr', 'a', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'figure', 'figcaption', 'abbr', 'wbr',
]);

/** Estos subárboles se descartan por completo, incluido su texto. */
const DROP_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form',
  'input', 'button', 'select', 'textarea', 'video', 'audio', 'canvas',
  'template', 'noscript', 'link', 'meta', 'base',
]);

const ALLOWED_STYLE_PROPERTIES = new Set([
  'color', 'background-color', 'font-family', 'font-size', 'font-style',
  'font-weight', 'font-variant', 'line-height', 'letter-spacing', 'word-spacing',
  'text-align', 'text-indent', 'text-transform', 'text-decoration',
  'vertical-align', 'white-space', 'margin', 'margin-top', 'margin-right',
  'margin-bottom', 'margin-left', 'padding', 'padding-top', 'padding-right',
  'padding-bottom', 'padding-left', 'border', 'border-top', 'border-right',
  'border-bottom', 'border-left', 'border-collapse', 'border-spacing', 'width',
  'height', 'max-width', 'max-height', 'min-width', 'display', 'float', 'clear',
  'page-break-before', 'page-break-after', 'page-break-inside', 'break-before',
  'break-after', 'break-inside', 'list-style-type', 'list-style-position',
  'quotes', 'hyphens', 'opacity', 'transform', 'box-shadow', 'outline-color',
]);

const MAX_CSS_CHARS = 200_000;
export const CSS_SCOPE = '.leeto-original';

/** Solo anclas internas: el lector no debe sacar al usuario de la lectura. */
function isSafeUrl(value: string): boolean {
  return value.trim().startsWith('#') && !/[\\{}<>"]/.test(value);
}

/** Ids de libro con prefijo fijo: permiten anclas internas sin chocar con la app. */
function bookAnchorId(id: string): string {
  return `leeto-${id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120)}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttribute(value: string): string {
  return escapeHtml(value);
}

/** Divide por `;` sin romper cadenas entre comillas. */
function splitDeclarations(value: string): string[] {
  const parts: string[] = [];
  let quote: string | undefined;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]!;
    if (quote) {
      if (char === quote && value[index - 1] !== '\\') quote = undefined;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ';') {
      parts.push(value.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

function isSafeDeclaration(declaration: string): string | undefined {
  const clean = declaration.trim().replace(/\s+/g, ' ');
  if (!clean || /!\s*important|[\\{}<>@]|\/\*|\*\//i.test(clean)) return undefined;
  const colon = clean.indexOf(':');
  if (colon < 0) return undefined;
  const name = clean.slice(0, colon).trim().toLowerCase();
  const value = clean.slice(colon + 1).trim();
  if (!value || !ALLOWED_STYLE_PROPERTIES.has(name)) return undefined;
  if (/url\s*\(|expression|behavior|@import/i.test(value)) return undefined;
  return `${name}: ${value}`;
}

function safeStyle(value: string | undefined): string {
  if (!value) return '';
  return splitDeclarations(value)
    .map(isSafeDeclaration)
    .filter((item): item is string => Boolean(item))
    .join('; ');
}

function parseHtml(html: string): Document | undefined {
  if (typeof DOMParser === 'undefined') return undefined;
  try {
    return new DOMParser().parseFromString(html, 'text/html');
  } catch {
    return undefined;
  }
}

/**
 * Serializa recursivamente: los nodos de texto se conservan y cualquier
 * hijo promovido de una etiqueta no permitida vuelve a pasar por el filtro.
 */
function serializeNode(node: Node): string {
  if (node.nodeType === 3) return escapeHtml(node.textContent ?? '');
  if (node.nodeType !== 1) return '';
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (DROP_TAGS.has(tag)) return '';

  const children = Array.from(element.childNodes).map(serializeNode).join('');
  // Las imágenes se extraen como bloques propios: no duplicarlas aquí.
  if (!ALLOWED_TAGS.has(tag) || tag === 'img') return children;

  const attributes: string[] = [];
  for (const attribute of Array.from(element.attributes)) {
    const name = attribute.name.toLowerCase();
    const value = attribute.value;
    if (name === 'style') {
      const clean = safeStyle(value);
      if (clean) attributes.push(`style="${escapeAttribute(clean)}"`);
    } else if (name === 'href') {
      if (isSafeUrl(value)) {
        const hash = value.trim().slice(1);
        const target = hash ? `#${bookAnchorId(hash)}` : '#';
        attributes.push(`href="${escapeAttribute(target)}"`, 'rel="noopener noreferrer"');
      }
    } else if (name === 'id' && value.trim()) {
      attributes.push(`id="${escapeAttribute(bookAnchorId(value.trim()))}"`);
    } else if (
      ['class', 'alt', 'title', 'lang', 'dir', 'colspan', 'rowspan'].includes(name)
    ) {
      attributes.push(`${name}="${escapeAttribute(value)}"`);
    }
  }

  const open = `<${tag}${attributes.length > 0 ? ` ${attributes.join(' ')}` : ''}>`;
  return `${open}${children}</${tag}>`;
}

/** Conserva el marcado del fragmento, eliminando contenido peligroso. */
export function sanitizeBlockHtml(html: string): string | undefined {
  if (!html || html.length > 50_000) return undefined;
  const document = parseHtml(html);
  if (!document) return undefined;
  const output = Array.from(document.body.childNodes).map(serializeNode).join('').trim();
  return output || undefined;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function matchingBrace(css: string, open: number): number {
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1;
    else if (css[index] === '}' && --depth === 0) return index;
  }
  return css.length;
}

function scopeSelector(selector: string): string | undefined {
  const trimmed = selector.trim();
  if (!trimmed || /^@/.test(trimmed) || /[{}<>\\]/.test(trimmed)) return undefined;
  const local = trimmed.replace(/^(html|body|:root)\b/i, '').trim();
  return local ? `${CSS_SCOPE} ${local}` : CSS_SCOPE;
}

/** Divide por comas sin romper `:not(a, b)`, atributos ni cadenas. */
function splitSelectors(header: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let index = 0; index < header.length; index += 1) {
    const char = header[index]!;
    if (quote) {
      if (char === quote && header[index - 1] !== '\\') quote = undefined;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1);
    else if (char === ',' && depth === 0) {
      result.push(header.slice(start, index));
      start = index + 1;
    }
  }
  result.push(header.slice(start));
  return result;
}

function cleanDeclarations(body: string): string {
  return splitDeclarations(body)
    .map(isSafeDeclaration)
    .filter((item): item is string => Boolean(item))
    .join('; ');
}

/** Sanea y limita el CSS al contenedor de lectura; devuelve CSS listo a inyectar. */
export function sanitizeCss(css: string): string {
  const source = stripComments(css).slice(0, MAX_CSS_CHARS);
  const rules: string[] = [];
  let index = 0;

  while (index < source.length) {
    const open = source.indexOf('{', index);
    if (open < 0) break;
    const header = source.slice(index, open).trim();
    const close = matchingBrace(source, open);
    const body = source.slice(open + 1, close);
    index = close + 1;

    if (/^@(import|charset|namespace|font-face|page|supports|keyframes|-.*keyframes)\b/i.test(header)) continue;
    if (header.startsWith('@media')) {
      const inner = sanitizeCss(body);
      if (inner) rules.push(`${header} { ${inner} }`);
      continue;
    }
    if (header.startsWith('@')) continue;

    const declarations = cleanDeclarations(body);
    if (!declarations) continue;
    const selectors = splitSelectors(header)
      .map(scopeSelector)
      .filter((value): value is string => Boolean(value));
    if (selectors.length === 0) continue;
    rules.push(`${selectors.join(', ')} { ${declarations} }`);
  }

  return rules.join('\n').slice(0, MAX_CSS_CHARS);
}
