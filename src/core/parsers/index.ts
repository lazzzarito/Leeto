import { hashBytes } from '@/lib/hash';
import { sanitizeBlockHtml, sanitizeCss } from './sanitize';
import {
  CBZ_MIME,
  detectMimeType,
  DOCX_MIME,
  EPUB_MIME,
  FB2_MIME,
  ODT_MIME,
  PDF_MIME,
} from './formats';
import {
  ParseError,
  type ByteArray,
  type ParseProgress,
  type ParseRequest,
  type ParseResult,
} from './types';
import { runParserWorker } from './workerClient';

/** DOMParser solo existe en el hilo principal: se sanea aquí, nunca en el worker. */
function sanitizeResult(result: ParseResult): ParseResult {
  const readingCss = result.readingCss ? sanitizeCss(result.readingCss) : '';
  return {
    ...result,
    ...(readingCss ? { readingCss } : { readingCss: undefined }),
    chapters: result.chapters.map((chapter) => ({
      ...chapter,
      blocks: chapter.blocks.map((block) =>
        block.type === 'text' && block.html
          ? { ...block, html: sanitizeBlockHtml(block.html) }
          : block,
      ),
    })),
  };
}

/** Hash + parseo: EPUB en worker, PDF con PDF.js y texto en el hilo principal. */
export async function parseFile(
  file: File,
  onProgress: (progress: ParseProgress) => void,
  contentHash?: string,
  preloadedBytes?: ByteArray,
): Promise<ParseResult> {
  // El importador ya leyó el archivo para calcular el hash: releerlo duplicaba
  // el pico de memoria con libros grandes en WebViews móviles.
  const bytes: ByteArray = preloadedBytes ?? new Uint8Array(await file.arrayBuffer());
  const mimeType = detectMimeType(file, bytes);
  if (!mimeType) {
    throw new ParseError(
      'Formato no soportado. Leeto admite EPUB, PDF con texto, FB2, DOCX, ODT, CBZ, TXT, Markdown y HTML.',
      'INVALID_FORMAT',
    );
  }

  const request: ParseRequest = {
    contentHash: contentHash ?? (await hashBytes(bytes)),
    fileName: file.name,
    fileSize: file.size,
    mimeType,
    bytes,
  };

  if (mimeType === EPUB_MIME) {
    return sanitizeResult(await runParserWorker('epub', request, onProgress));
  }

  if (mimeType === PDF_MIME) {
    // PDF.js es pesado: se carga solo cuando se importa un PDF.
    const { parsePdf } = await import('./pdf');
    return sanitizeResult(await parsePdf(request, onProgress));
  }

  if (mimeType === FB2_MIME) {
    const { parseFb2 } = await import('./fb2');
    return sanitizeResult(await parseFb2(request, onProgress));
  }

  if (mimeType === DOCX_MIME || mimeType === ODT_MIME) {
    const { parseDocx, parseOdt } = await import('./office');
    return sanitizeResult(
      await (mimeType === DOCX_MIME ? parseDocx(request, onProgress) : parseOdt(request, onProgress)),
    );
  }

  if (mimeType === CBZ_MIME) {
    const { parseCbz } = await import('./cbz');
    return sanitizeResult(await parseCbz(request, onProgress));
  }

  const { parseText } = await import('./text');
  return sanitizeResult(await parseText(request, onProgress));
}

export {
  CBZ_MIME,
  detectMimeType,
  DOCX_MIME,
  EPUB_MIME,
  FB2_MIME,
  ODT_MIME,
  HTML_MIME,
  MARKDOWN_MIME,
  PDF_MIME,
  TXT_MIME,
} from './formats';
export { ParseError, type ParseProgress, type ParseResult } from './types';
