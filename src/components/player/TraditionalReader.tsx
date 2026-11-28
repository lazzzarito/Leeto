import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Eye, Volume2 } from 'lucide-react';
import ImageBlock from '@/components/player/ImageBlock';
import PlayerSettingsDialog from '@/components/player/PlayerSettingsDialog';
import StoriesBar from '@/components/player/StoriesBar';
import TocDrawer from '@/components/player/TocDrawer';
import TraditionalTocSidebar from '@/components/player/TraditionalTocSidebar';
import TraditionalToolbar from '@/components/player/TraditionalToolbar';
import { useSettings, updateSettings } from '@/core/db/settings';
import { notifyLocalSyncChange } from '@/core/sync/scheduler';
import { usePlayerContext } from '@/core/player/PlayerProvider';
import {
  buildPages,
  findPageIndexForBlock,
  hasRealPages,
  type BookPage,
} from '@/core/player/pages';
import { getClipDuration } from '@/core/player/state';
import { ensureToc, findActiveTocPath } from '@/core/player/toc';
import { useBookProgressState } from '@/hooks/useLibrary';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { cn } from '@/lib/cn';
import type { LeetoBook, TocEntry } from '@/types';

interface TraditionalReaderProps {
  book: LeetoBook;
}

interface LocatedBlock {
  block: LeetoBook['chapters'][number]['blocks'][number];
  chapterIndex: number;
  showChapterTitle: boolean;
}

const SCROLL_SAVE_DEBOUNCE_MS = 400;
const HIGHLIGHT_MS = 700;

const titleKey = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();

/** Los títulos `Capítulo N` son marcadores de posición del parser, no del libro. */
export function shouldInjectChapterTitle(chapter: LeetoBook['chapters'][number]): boolean {
  const title = chapter.title?.trim();
  if (!title || /^cap[ií]tulo\s+\d+$/i.test(title)) return false;

  const key = titleKey(title);
  // Si el propio capítulo ya trae el título (aunque sea en un bloque posterior
  // o con otra capitalidad), añadir otro produce encabezados duplicados.
  const opening = chapter.blocks.filter((block) => block.type === 'text').slice(0, 8);
  return !opening.some((block, position) => {
    if (block.type !== 'text') return false;
    const content = titleKey(block.content);
    if (!content || content.length > 120) return false;
    if (content === key) return true;
    const isHeading = block.heading === true || /<h[1-6]\b/i.test(block.html ?? '');
    const nearStart = position <= 3;
    return (
      (isHeading || nearStart) &&
      content.length >= 4 &&
      (key.includes(content) || content.includes(key))
    );
  });
}

/** Lector clásico: scroll vertical o horizontal continuo, sin avance automático. */
export default function TraditionalReader({ book }: TraditionalReaderProps) {
  const settings = useSettings();
  const player = usePlayerContext();
  const { progress, loaded: progressLoaded } = useBookProgressState(book.id);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [uiVisible, setUiVisible] = useState(true);
  const [currentPage, setCurrentPage] = useState(0);
  const [highlightId, setHighlightId] = useState<string | undefined>(undefined);
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const [measuredGroups, setMeasuredGroups] = useState<string[][]>([]);
  const [measureTick, setMeasureTick] = useState(0);
  const measureHeightRef = useRef(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const blockRefs = useRef(new Map<string, HTMLElement>());
  const pageRefs = useRef(new Map<number, HTMLElement>());
  const programmaticScrollRef = useRef(false);
  const programmaticTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const voiceClipRef = useRef<number | undefined>(undefined);
  const voiceWordRefs = useRef(new Map<string, Array<HTMLSpanElement | null>>());
  const voiceBlockRef = useRef<string | undefined>(undefined);
  const gestureLockRef = useRef(0);
  const viewKeyRef = useRef<string | undefined>(undefined);
  const wheelHandlerRef = useRef<(event: WheelEvent) => void>(() => undefined);

  const isHorizontal = settings.readingLayout === 'horizontal';
  const reducedMotion = useReducedMotion(settings.reducedMotion);

  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // En horizontal cada página debe caber en la pantalla: si el usuario pide
  // 350 palabras en un móvil, se ajusta al espacio real para no tener que
  // desplazarse también hacia abajo dentro de cada página.
  const wordsPerPage = useMemo(() => {
    if (!isHorizontal) return settings.wordsPerPage;
    const lineHeight = Math.max(14, settings.fontSize * settings.lineHeight);
    const chrome = viewport.width < 640 ? 104 : 84;
    const usableHeight = Math.max(240, viewport.height - chrome);
    const lines = Math.floor(usableHeight / lineHeight);
    const charWidth = Math.max(6, settings.fontSize * 0.5);
    const contentWidth = Math.min(viewport.width - 40, 70 * charWidth);
    const charsPerLine = Math.max(24, Math.floor(contentWidth / charWidth));
    const fitted = Math.floor((lines * charsPerLine) / 6);
    return Math.max(60, Math.min(settings.wordsPerPage, fitted));
  }, [
    isHorizontal,
    settings.fontSize,
    settings.lineHeight,
    settings.wordsPerPage,
    viewport.height,
    viewport.width,
  ]);
  const chromeVisible = !fullscreen || uiVisible;
  const entries = useMemo(() => ensureToc({ chapters: book.chapters, toc: book.toc }), [book]);
  const activeClip = player.clip;
  const voiceEnabled = settings.ttsEnabled;
  const voicePlaying = player.state.status === 'playing';
  const voiceDuration = getClipDuration(player.state);
  const voiceFraction =
    voiceDuration > 0
      ? Math.min(1, Math.max(0, player.state.elapsedMs / voiceDuration))
      : 0;
  const activePath = useMemo(
    () => findActiveTocPath(entries, activeClip, book.chapters),
    [entries, activeClip, book.chapters],
  );
  const clipForBlock = useMemo(() => {
    const map = new Map<string, number>();
    player.state.clips.forEach((clip, index) => {
      if (!map.has(clip.block.id)) map.set(clip.block.id, index);
    });
    return map;
  }, [player.state.clips]);

  const allBlocks = useMemo<LocatedBlock[]>(
    () =>
      book.chapters.flatMap((chapter) =>
        chapter.blocks.map((block, index) => ({
          block,
          chapterIndex: chapter.index,
          showChapterTitle: index === 0 && shouldInjectChapterTitle(chapter),
        })),
      ),
    [book.chapters],
  );
  const pages = useMemo(() => buildPages(book, wordsPerPage), [book, wordsPerPage]);
  const pageGroups = useMemo(() => {
    if (pages.length === 0) return [allBlocks];
    return pages.map((page) => {
      const start = allBlocks.findIndex((item) => item.block.id === page.startBlockId);
      const end = allBlocks.findIndex((item) => item.block.id === page.endBlockId);
      return start < 0 || end < start ? [] : allBlocks.slice(start, end + 1);
    });
  }, [allBlocks, pages]);
  const chapterTitles = useMemo(
    () => new Map(book.chapters.map((chapter) => [chapter.index, chapter.title])),
    [book.chapters],
  );
  const locatedById = useMemo(
    () => new Map(allBlocks.map((item) => [item.block.id, item])),
    [allBlocks],
  );
  const measureWidth = Math.max(
    200,
    Math.min(viewport.width, 70 * settings.fontSize * 0.5) - (viewport.width >= 640 ? 80 : 40),
  );

  // Paginación real por altura: mide los bloques con la tipografía definitiva
  // y los reparte en páginas que caben en la pantalla, sin scroll vertical.
  useLayoutEffect(() => {
    if (!isHorizontal || allBlocks.length === 0) return;
    const root = scrollRef.current;
    const measure = measureRef.current;
    if (!root || !measure) return;
    const content = document.querySelector<HTMLElement>('.leeto-slide-content');
    const contentStyle = content ? getComputedStyle(content) : undefined;
    const paddingY = contentStyle
      ? parseFloat(contentStyle.paddingTop) + parseFloat(contentStyle.paddingBottom)
      : 64;
    const paddingX = contentStyle
      ? parseFloat(contentStyle.paddingLeft) + parseFloat(contentStyle.paddingRight)
      : 40;
    const available = Math.max(
      160,
      root.clientHeight - (Number.isFinite(paddingY) ? paddingY : 64),
    );
    // Medir con el ancho real del área de texto evita desajustes entre paginar
    // y renderizar cuando el libro trae su propio CSS.
    if (content) {
      measure.style.width = `${Math.max(200, content.clientWidth - (Number.isFinite(paddingX) ? paddingX : 40))}px`;
    }
    const groups: string[][] = [];
    let current: string[] = [];
    let height = 0;
    Array.from(measure.querySelectorAll('section')).forEach((element, index) => {
      const item = allBlocks[index];
      if (!item) return;
      const style = getComputedStyle(element);
      const blockHeight =
        element.getBoundingClientRect().height +
        (parseFloat(style.marginTop) || 0) +
        (parseFloat(style.marginBottom) || 0);
      if (current.length > 0 && height + blockHeight > available) {
        groups.push(current);
        current = [];
        height = 0;
      }
      current.push(item.block.id);
      height += blockHeight;
    });
    if (current.length > 0) groups.push(current);
    setMeasuredGroups(groups);
  }, [
    allBlocks,
    book.readingCss,
    chromeVisible,
    isHorizontal,
    measureTick,
    voiceEnabled,
    measureWidth,
    settings.fontSize,
    settings.lineHeight,
    viewport.height,
  ]);

  useEffect(() => {
    if (!isHorizontal) return;
    let cancelled = false;
    if (document.fonts) {
      void document.fonts.ready.then(() => {
        if (!cancelled) setMeasureTick((value) => value + 1);
      });
    }
    const element = measureRef.current;
    if (element && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        const height = Math.round(element.getBoundingClientRect().height);
        if (height === measureHeightRef.current) return;
        measureHeightRef.current = height;
        setMeasureTick((value) => value + 1);
      });
      observer.observe(element);
      return () => {
        cancelled = true;
        observer.disconnect();
      };
    }
    return () => {
      cancelled = true;
    };
  }, [isHorizontal]);

  const activePages = useMemo<BookPage[]>(() => {
    if (!isHorizontal || measuredGroups.length === 0) return pages;
    return measuredGroups.map((ids, index) => {
      const start = ids[0]!;
      const end = ids[ids.length - 1]!;
      const original = pages[findPageIndexForBlock(pages, start)];
      return {
        number: original?.number ?? index + 1,
        chapterIndex: locatedById.get(start)?.chapterIndex ?? original?.chapterIndex ?? 0,
        startBlockId: start,
        endBlockId: end,
        source: original?.source ?? 'estimated',
      };
    });
  }, [isHorizontal, locatedById, measuredGroups, pages]);

  const activeGroups = useMemo(() => {
    if (!isHorizontal || measuredGroups.length === 0) return pageGroups;
    return measuredGroups.map((ids) =>
      ids
        .map((id) => locatedById.get(id))
        .filter((item): item is LocatedBlock => item !== undefined),
    );
  }, [isHorizontal, locatedById, measuredGroups, pageGroups]);

  const clearTimer = (ref: { current: ReturnType<typeof setTimeout> | undefined }) => {
    if (ref.current) clearTimeout(ref.current);
    ref.current = undefined;
  };

  const markProgrammaticScroll = useCallback(
    (smooth: boolean) => {
      programmaticScrollRef.current = true;
      clearTimer(programmaticTimerRef);
      // `scrollend` no existe en todos los navegadores: el temporizador es el
      // fallback para no ignorar el scroll del usuario para siempre.
      programmaticTimerRef.current = setTimeout(() => {
        programmaticScrollRef.current = false;
      }, smooth ? 900 : 250);
    },
    [],
  );

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const finish = () => {
      programmaticScrollRef.current = false;
      clearTimer(programmaticTimerRef);
    };
    root.addEventListener('scrollend', finish);
    return () => root.removeEventListener('scrollend', finish);
  }, []);

  const scrollToBlock = useCallback(
    (blockId: string, smooth: boolean) => {
      const root = scrollRef.current;
      if (isHorizontal) {
        const page = pageRefs.current.get(findPageIndexForBlock(activePages, blockId));
        if (!root || !page) return;
        markProgrammaticScroll(smooth);
        // `scrollIntoView` también mueve el eje vertical y el contenedor
        // exterior; en horizontal solo debe desplazarse el carrusel de páginas.
        const left =
          page.getBoundingClientRect().left - root.getBoundingClientRect().left + root.scrollLeft;
        root.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
        return;
      }
      const element = blockRefs.current.get(blockId);
      if (!element) return;
      markProgrammaticScroll(smooth);
      element.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    },
    [activePages, isHorizontal, markProgrammaticScroll],
  );

  const flashBlock = useCallback((blockId: string) => {
    clearTimer(highlightTimerRef);
    setHighlightId(blockId);
    highlightTimerRef.current = setTimeout(() => setHighlightId(undefined), HIGHLIGHT_MS);
  }, []);

  const seekToBlock = useCallback(
    (blockId: string) => {
      const index = clipForBlock.get(blockId);
      if (index === undefined || index === player.state.clipIndex) return;
      player.seekTo(index);
    },
    [clipForBlock, player],
  );

  const goToPage = useCallback(
    (index: number, smooth = true) => {
      if (activeGroups.length === 0) return;
      const target = Math.max(0, Math.min(activeGroups.length - 1, index));
      setCurrentPage(target);
      const blockId = activeGroups[target]?.[0]?.block.id;
      if (blockId) {
        scrollToBlock(blockId, smooth);
        // El scroll es programado: `handleScroll` no guardaría el progreso.
        seekToBlock(blockId);
      }
    },
    [activeGroups, scrollToBlock, seekToBlock],
  );

  // Reanuda en el bloque guardado sin animación ni escritura de progreso.
  // La clave incluye libro, eje y paginado: cambiar de vista recoloca la lectura.
  const viewKey = `${book.id}|${isHorizontal ? 'horizontal' : 'vertical'}|${activePages.length}`;
  useEffect(() => {
    if (!progressLoaded || allBlocks.length === 0) return;
    if (viewKeyRef.current === viewKey) return;
    viewKeyRef.current = viewKey;
    const preferred =
      progress?.blockId ??
      player.state.clips[player.state.clipIndex]?.block.id ??
      allBlocks[0]?.block.id;
    const blockId = allBlocks.some((item) => item.block.id === preferred)
      ? preferred
      : allBlocks[0]?.block.id;
    if (!blockId) return;
    if (isHorizontal) {
      const index = findPageIndexForBlock(activePages, blockId);
      setCurrentPage(index);
      scrollToBlock(blockId, false);
    } else {
      scrollToBlock(blockId, false);
    }
  }, [
    allBlocks,
    activePages,
    isHorizontal,
    player.state.clipIndex,
    player.state.clips,
    progress?.blockId,
    progressLoaded,
    scrollToBlock,
    viewKey,
  ]);

  // Scroll vertical: el bloque visible decide la posición persistida.
  useEffect(() => {
    if (isHorizontal || allBlocks.length === 0) return;
    const root = scrollRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (items) => {
        if (programmaticScrollRef.current) return;
        const visible = items
          .filter((item) => item.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        const blockId = visible?.target.getAttribute('data-block-id');
        if (!blockId) return;
        clearTimer(saveTimerRef);
        saveTimerRef.current = setTimeout(() => seekToBlock(blockId), SCROLL_SAVE_DEBOUNCE_MS);
      },
      { root, rootMargin: '-15% 0px -55% 0px', threshold: 0 },
    );
    allBlocks.forEach(({ block }) => {
      const element = blockRefs.current.get(block.id);
      if (element) observer.observe(element);
    });
    return () => {
      observer.disconnect();
      clearTimer(saveTimerRef);
    };
  }, [allBlocks, isHorizontal, seekToBlock]);

  // Con la voz, el reproductor cambia de clip al terminar cada fragmento: la
  // vista sigue al texto leído en cualquiera de los dos ejes.
  useEffect(() => {
    const index = player.state.clipIndex;
    if (voiceClipRef.current === undefined) {
      voiceClipRef.current = index;
      return;
    }
    if (voiceClipRef.current === index) return;
    voiceClipRef.current = index;
    if (player.state.status !== 'playing') return;
    const clip = player.state.clips[index];
    if (!clip) return;
    if (isHorizontal) {
      const target = findPageIndexForBlock(activePages, clip.block.id);
      setCurrentPage(target);
    }
    scrollToBlock(clip.block.id, !reducedMotion);
  }, [
    activePages,
    isHorizontal,
    player.state.clipIndex,
    player.state.clips,
    player.state.status,
    reducedMotion,
    scrollToBlock,
  ]);

  // El resaltado palabra por palabra se escribe en el DOM, igual que en el
  // lector moderno: los boundary de voz mueven `activeWordIndex` sin reedificar
  // el texto del libro.
  useEffect(() => {
    const reset = (blockId?: string) => {
      if (!blockId) return;
      voiceWordRefs.current.get(blockId)?.forEach((element) => {
        if (!element) return;
        element.dataset.playhead = 'uniform';
        element.removeAttribute('aria-current');
      });
    };
    const previous = voiceBlockRef.current;
    const current = voiceEnabled && !reducedMotion ? activeClip?.block.id : undefined;
    if (previous && previous !== current) reset(previous);
    voiceBlockRef.current = current;
    if (!current) return;
    const words = voiceWordRefs.current.get(current);
    if (!words?.length) return;
    const index = Math.min(words.length - 1, Math.max(0, player.activeWordIndex));
    words.forEach((element, position) => {
      if (!element) return;
      const state = position < index ? 'read' : position === index ? 'active' : 'future';
      if (element.dataset.playhead === state) return;
      element.dataset.playhead = state;
      if (state === 'active') element.setAttribute('aria-current', 'true');
      else element.removeAttribute('aria-current');
    });
  }, [activeClip?.block.id, player.activeWordIndex, reducedMotion, voiceEnabled]);

  useEffect(() => {
    const onChange = () => {
      const active = Boolean(document.fullscreenElement);
      setFullscreen(active);
      setUiVisible(!active);
      if (active) {
        setTocOpen(false);
        setSettingsOpen(false);
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (tocOpen || settingsOpen) return;
      if (fullscreen && !uiVisible && event.key.toLowerCase() !== 'f') return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
      ) return;
      switch (event.key) {
        case 't':
        case 'T':
          setSidebarOpen((value) => !value);
          break;
        case 'f':
        case 'F':
          if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
          else void rootRef.current?.requestFullscreen?.().catch(() => {});
          break;
        case 'q':
        case 'Q':
          void player.saveQuote();
          break;
        case 'PageDown':
        case 'ArrowRight':
          if (!isHorizontal) return;
          event.preventDefault();
          goToPage(currentPage + 1, !reducedMotion);
          break;
        case 'PageUp':
        case 'ArrowLeft':
          if (!isHorizontal) return;
          event.preventDefault();
          goToPage(currentPage - 1, !reducedMotion);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentPage, fullscreen, goToPage, isHorizontal, player, reducedMotion, settingsOpen, tocOpen, uiVisible]);

  useEffect(
    () => () => {
      clearTimer(programmaticTimerRef);
      clearTimer(saveTimerRef);
      clearTimer(highlightTimerRef);
    },
    [],
  );

  const handleScroll = () => {
    if (programmaticScrollRef.current) return;
    if (player.state.status === 'playing') player.pause();
    if (!isHorizontal) return;
    const root = scrollRef.current;
    if (!root || activeGroups.length === 0) return;
    // Cada diapositiva ocupa todo el ancho del contenedor: comparar rectángulos
    // evita mezclar `offsetLeft` de padres distintos.
    let index = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    const rootLeft = root.getBoundingClientRect().left;
    for (const [pageIndex, element] of pageRefs.current) {
      const distance = Math.abs(element.getBoundingClientRect().left - rootLeft);
      if (distance < bestDistance) {
        bestDistance = distance;
        index = pageIndex;
      }
    }
    if (index !== currentPage) setCurrentPage(index);
    clearTimer(saveTimerRef);
    saveTimerRef.current = setTimeout(() => {
      const blockId = activeGroups[index]?.[0]?.block.id;
      if (blockId) seekToBlock(blockId);
    }, SCROLL_SAVE_DEBOUNCE_MS);
  };

  const handleWheel = (event: WheelEvent) => {
    if (!isHorizontal) return;
    // La página interior también tiene scroll vertical: evitar el default impide
    // que una sola rueda mueva el contenedor y la página a la vez.
    event.preventDefault();
    if (player.state.status === 'playing') player.pause();
    const delta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (Math.abs(delta) < 8) return;
    const now = Date.now();
    if (now < gestureLockRef.current) return;
    gestureLockRef.current = now + 350;
    goToPage(currentPage + (delta > 0 ? 1 : -1), !reducedMotion);
  };
  wheelHandlerRef.current = handleWheel;

  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !isHorizontal) return;
    const listener = (event: WheelEvent) => wheelHandlerRef.current(event);
    root.addEventListener('wheel', listener, { passive: false });
    return () => root.removeEventListener('wheel', listener);
  }, [isHorizontal]);

  const toggleVoice = () => {
    const enabled = !settings.ttsEnabled;
    void updateSettings({ ttsEnabled: enabled }).then(notifyLocalSyncChange);
    if (enabled) player.play();
    else player.pause();
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void rootRef.current?.requestFullscreen?.().catch(() => {});
  };

  const selectTocEntry = (entry: TocEntry) => {
    const blockId = entry.blockId ?? book.chapters[entry.chapterIndex]?.blocks[0]?.id;
    if (!blockId) return;
    if (player.state.status === 'playing') player.pause();
    if (isHorizontal) setCurrentPage(findPageIndexForBlock(activePages, blockId));
    seekToBlock(blockId);
    scrollToBlock(blockId, !reducedMotion);
    flashBlock(blockId);
    setTocOpen(false);
  };

  const typography = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
  };

  const renderBlockContent = ({ block, chapterIndex, showChapterTitle }: LocatedBlock) => (
    <>
      {showChapterTitle && (
        <h2 className="mb-6 mt-2 text-[1.9em] leading-tight font-semibold tracking-tight sm:text-[2.1em]">
          {chapterTitles.get(chapterIndex)}
        </h2>
      )}
      {block.type === 'text' ? (
        block.html ? (
          <div dangerouslySetInnerHTML={{ __html: block.html }} />
        ) : (
          <p
            className={cn(
              'whitespace-pre-wrap',
              block.heading === true &&
                cn(
                  'mt-8 mb-4 font-semibold',
                  block.headingLevel === 1
                    ? 'text-[1.7em]'
                    : block.headingLevel === 2
                      ? 'text-[1.45em]'
                      : 'text-[1.25em]',
                ),
            )}
          >
            {voiceEnabled
              ? block.content.split(/\s+/).filter(Boolean).map((word, index, words) => (
                  <span
                    key={index}
                    ref={(element) => {
                      let refs = voiceWordRefs.current.get(block.id);
                      if (!refs) {
                        refs = [];
                        voiceWordRefs.current.set(block.id, refs);
                      }
                      refs[index] = element;
                    }}
                    data-playhead="uniform"
                    className="kinetic-word"
                  >
                    {word}
                    {index < words.length - 1 ? ' ' : ''}
                  </span>
                ))
              : block.content}
          </p>
        )
      ) : (
        <ImageBlock
          assetId={block.assetId}
          alt={block.alt}
          caption={block.caption}
          kenBurns={false}
          className="my-8"
        />
      )}
    </>
  );

  const renderBlock = (item: LocatedBlock) => (
    <section
      key={item.block.id}
      data-block-id={item.block.id}
      ref={(element) => {
        if (element) blockRefs.current.set(item.block.id, element);
        else blockRefs.current.delete(item.block.id);
      }}
      style={typography}
      className={cn(
        'mb-6 scroll-mt-20',
        voiceEnabled && activeClip?.block.id === item.block.id && 'leeto-voice-active',
        highlightId === item.block.id && !reducedMotion && 'traditional-highlight',
      )}
    >
      {renderBlockContent(item)}
    </section>
  );

  return (
    <div
      ref={rootRef}
      className="bg-reader text-reader relative flex h-[100dvh] w-full flex-col overflow-hidden"
    >
      {book.readingCss && <style>{book.readingCss}</style>}
      {isHorizontal && (
        <div
          ref={measureRef}
          aria-hidden="true"
          className="font-reading pointer-events-none absolute h-auto"
          style={{ left: -9999, top: 0, width: measureWidth, visibility: 'hidden', ...typography }}
        >
          <div className="leeto-original">
            {allBlocks.map((item) => (
              <section key={item.block.id} style={typography} className="mb-6">
                {renderBlockContent(item)}
              </section>
            ))}
          </div>
        </div>
      )}
      {fullscreen && !uiVisible && (
        <button
          type="button"
          onClick={() => setUiVisible(true)}
          aria-label="Mostrar controles de lectura"
          className="bg-reader/80 text-reader hover:bg-muted fixed top-3 right-3 z-[80] flex size-10 items-center justify-center rounded-full backdrop-blur"
        >
          <Eye className="size-5" aria-hidden="true" />
        </button>
      )}

      {chromeVisible && (
        <TraditionalToolbar
          chapterTitle={chapterTitles.get(activeClip?.chapterIndex ?? 0) ?? book.title}
          percentage={player.percentage}
          sidebarOpen={sidebarOpen}
          voiceEnabled={settings.ttsEnabled}
          fullscreen={fullscreen}
          onToggleSidebar={() => setSidebarOpen((value) => !value)}
          onOpenToc={() => setTocOpen(true)}
          onQuote={() => void player.saveQuote()}
          onSettings={() => setSettingsOpen(true)}
          onToggleVoice={toggleVoice}
          onToggleFullscreen={toggleFullscreen}
        />
      )}

      {chromeVisible && voiceEnabled && (
        <div className="bg-reader/95 border-border/50 shrink-0 border-b px-3 py-1.5 sm:px-5">
          <div className="mx-auto flex max-w-[70ch] items-center gap-2 text-[11px]" aria-hidden="true">
            <Volume2
              className={cn('size-3.5 shrink-0', voicePlaying && 'leeto-voice-live')}
              aria-hidden="true"
            />
            <span className="text-muted-foreground min-w-0 flex-1 truncate">
              {chapterTitles.get(activeClip?.chapterIndex ?? 0) ?? book.title} · fragmento{' '}
              {(activeClip?.segmentIndex ?? 0) + 1} de {activeClip?.segmentCount ?? 1}
            </span>
            <span className="tabular-nums opacity-60">{Math.round(voiceFraction * 100)}%</span>
          </div>
          <div className="bg-muted mx-auto mt-1 h-[2px] max-w-[70ch] overflow-hidden rounded-full" aria-hidden="true">
            <div
              className="bg-primary h-full rounded-full transition-[width] duration-150 ease-linear"
              style={{ width: `${voiceFraction * 100}%` }}
            />
          </div>
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {voiceEnabled && activeClip
          ? `Fragmento ${activeClip.segmentIndex + 1} de ${activeClip.segmentCount} de ${chapterTitles.get(activeClip.chapterIndex) ?? book.title}`
          : ''}
      </p>

      {isHorizontal && chromeVisible && activePages.length > 0 && (
        <div className="pointer-events-none absolute top-16 left-1/2 z-10 -translate-x-1/2 text-xs opacity-60">
          pág. {currentPage + 1} de {activePages.length}
          {hasRealPages(book) ? ' (reales)' : ' (estimadas)'}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {chromeVisible && (
          <TraditionalTocSidebar
            open={sidebarOpen}
            entries={entries}
            activePath={activePath}
            percentage={player.percentage}
            onSelect={selectTocEntry}
            onClose={() => setSidebarOpen(false)}
          />
        )}

        <main
          ref={scrollRef}
          onScroll={handleScroll}
          className={cn(
            'scroll-touch min-h-0 flex-1 overscroll-contain',
            isHorizontal
              ? 'leeto-horizontal-scroll flex touch-pan-x snap-x snap-mandatory snap-always overflow-x-auto overflow-y-hidden'
              : 'overflow-y-auto px-5 py-8 sm:px-10 md:py-12',
          )}
        >
          {activeGroups.map((group, index) => (
            <Fragment key={`page-${index}`}>
              <div
                ref={(element) => {
                  if (!element) pageRefs.current.delete(index);
                  else pageRefs.current.set(index, element);
                }}
                className={cn(
                  'font-reading',
                  isHorizontal
                    ? 'h-full w-full shrink-0 snap-start snap-always overflow-y-auto'
                    : 'mx-auto max-w-[70ch]',
                )}
              >
                <div
                  className={cn(
                    isHorizontal &&
                      'leeto-slide-content mx-auto max-w-[70ch] px-5 py-8 sm:px-10 md:py-12',
                  )}
                >
                  <div className="leeto-original">{group.map(renderBlock)}</div>
                </div>
              </div>
              {!isHorizontal && index < activeGroups.length - 1 && (
                <div
                  className="text-muted-foreground mx-auto my-10 flex max-w-[70ch] items-center gap-3 text-[11px] tracking-wide uppercase"
                  aria-hidden="true"
                >
                  <span className="bg-border h-px flex-1" />
                  <span>pág. {activePages[index]?.number ?? index + 1}</span>
                  <span className="bg-border h-px flex-1" />
                </div>
              )}
            </Fragment>
          ))}
        </main>
      </div>

      {chromeVisible && (
        <div className="shrink-0 px-3 pb-2 sm:hidden">
          <StoriesBar percentage={player.percentage} />
        </div>
      )}

      <TocDrawer
        open={tocOpen}
        onOpenChange={setTocOpen}
        chapters={book.chapters}
        toc={book.toc}
        clips={player.state.clips}
        activeClipIndex={player.state.clipIndex}
        percentage={player.percentage}
        onSeek={(index) => {
          if (player.state.status === 'playing') player.pause();
          player.seekTo(index);
          const blockId = player.state.clips[index]?.block.id;
          if (blockId) {
            if (isHorizontal) setCurrentPage(findPageIndexForBlock(activePages, blockId));
            scrollToBlock(blockId, !reducedMotion);
            flashBlock(blockId);
          }
        }}
      />
      <PlayerSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        book={book}
        voices={player.tts.voices}
      />
    </div>
  );
}
