import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type TouchEvent,
} from 'react';
import { Eye } from 'lucide-react';
import ImageBlock from '@/components/player/ImageBlock';
import PlayerSettingsDialog from '@/components/player/PlayerSettingsDialog';
import StoriesBar from '@/components/player/StoriesBar';
import TocDrawer from '@/components/player/TocDrawer';
import TraditionalTocSidebar from '@/components/player/TraditionalTocSidebar';
import TraditionalToolbar from '@/components/player/TraditionalToolbar';
import { useSettings, updateSettings } from '@/core/db/settings';
import { notifyLocalSyncChange } from '@/core/sync/scheduler';
import { usePlayerContext } from '@/core/player/PlayerProvider';
import { buildPages, findPageIndexForBlock, hasRealPages } from '@/core/player/pages';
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

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLElement>(null);
  const blockRefs = useRef(new Map<string, HTMLElement>());
  const pageRefs = useRef(new Map<number, HTMLElement>());
  const programmaticScrollRef = useRef(false);
  const programmaticTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const voiceClipRef = useRef<number | undefined>(undefined);
  const gestureStartRef = useRef<{ x: number; y: number } | undefined>(undefined);
  const gestureLockRef = useRef(0);
  const viewKeyRef = useRef<string | undefined>(undefined);
  const wheelHandlerRef = useRef<(event: WheelEvent) => void>(() => undefined);

  const isHorizontal = settings.readingLayout === 'horizontal';
  const reducedMotion = useReducedMotion(settings.reducedMotion);
  const chromeVisible = !fullscreen || uiVisible;
  const entries = useMemo(() => ensureToc({ chapters: book.chapters, toc: book.toc }), [book]);
  const activeClip = player.clip;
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
  const pages = useMemo(
    () => buildPages(book, settings.wordsPerPage),
    [book, settings.wordsPerPage],
  );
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
      let element = blockRefs.current.get(blockId);
      if (isHorizontal) {
        const index = findPageIndexForBlock(pages, blockId);
        element = pageRefs.current.get(index) ?? element;
      }
      if (!element) return;
      markProgrammaticScroll(smooth);
      element.scrollIntoView({
        behavior: smooth ? 'smooth' : 'auto',
        block: isHorizontal ? 'nearest' : 'start',
        inline: isHorizontal ? 'start' : 'nearest',
      });
    },
    [isHorizontal, markProgrammaticScroll, pages],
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
      if (pageGroups.length === 0) return;
      const target = Math.max(0, Math.min(pageGroups.length - 1, index));
      setCurrentPage(target);
      const blockId = pageGroups[target]?.[0]?.block.id;
      if (blockId) {
        scrollToBlock(blockId, smooth);
        // El scroll es programado: `handleScroll` no guardaría el progreso.
        seekToBlock(blockId);
      }
    },
    [pageGroups, scrollToBlock, seekToBlock],
  );

  // Reanuda en el bloque guardado sin animación ni escritura de progreso.
  // La clave incluye libro, eje y paginado: cambiar de vista recoloca la lectura.
  const viewKey = `${book.id}|${isHorizontal ? 'horizontal' : 'vertical'}|${settings.wordsPerPage}`;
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
      const index = findPageIndexForBlock(pages, blockId);
      setCurrentPage(index);
      const page = pageRefs.current.get(index);
      if (page) {
        markProgrammaticScroll(false);
        page.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'start' });
      }
    } else {
      scrollToBlock(blockId, false);
    }
  }, [
    allBlocks,
    isHorizontal,
    markProgrammaticScroll,
    pages,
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
      const target = findPageIndexForBlock(pages, clip.block.id);
      setCurrentPage(target);
    }
    scrollToBlock(clip.block.id, !reducedMotion);
  }, [
    isHorizontal,
    pages,
    player.state.clipIndex,
    player.state.clips,
    player.state.status,
    reducedMotion,
    scrollToBlock,
  ]);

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
    if (!root || pageGroups.length === 0) return;
    // Calcular por rectángulos: `offsetLeft` mezcla offsetParents distintos
    // entre el contenedor y las páginas, y elegía siempre la primera.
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
    setCurrentPage(index);
    clearTimer(saveTimerRef);
    saveTimerRef.current = setTimeout(() => {
      const blockId = pageGroups[index]?.[0]?.block.id;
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

  const handleTouchStart = (event: TouchEvent<HTMLElement>) => {
    const touch = event.touches[0];
    gestureStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : undefined;
  };

  const handleTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const start = gestureStartRef.current;
    gestureStartRef.current = undefined;
    if (!isHorizontal || !start) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy)) return;
    const now = Date.now();
    if (now < gestureLockRef.current) return;
    gestureLockRef.current = now + 350;
    goToPage(currentPage + (dx < 0 ? 1 : -1), !reducedMotion);
  };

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
    if (isHorizontal) setCurrentPage(findPageIndexForBlock(pages, blockId));
    seekToBlock(blockId);
    scrollToBlock(blockId, !reducedMotion);
    flashBlock(blockId);
    setTocOpen(false);
  };

  const typography = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
  };

  const renderBlock = ({ block, chapterIndex, showChapterTitle }: LocatedBlock) => (
    <section
      key={block.id}
      data-block-id={block.id}
      ref={(element) => {
        if (element) blockRefs.current.set(block.id, element);
        else blockRefs.current.delete(block.id);
      }}
      style={typography}
      className={cn(
        'mb-6 scroll-mt-20',
        highlightId === block.id && !reducedMotion && 'traditional-highlight',
      )}
    >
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
            {block.content}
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
    </section>
  );

  return (
    <div
      ref={rootRef}
      className="bg-reader text-reader relative flex h-[100dvh] w-full flex-col overflow-hidden"
    >
      {book.readingCss && <style>{book.readingCss}</style>}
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

      {isHorizontal && chromeVisible && pages.length > 0 && (
        <div className="pointer-events-none absolute top-16 left-1/2 z-10 -translate-x-1/2 text-xs opacity-60">
          pág. {currentPage + 1} de {pages.length}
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
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onTouchMove={() => {
            if (!programmaticScrollRef.current && player.state.status === 'playing') player.pause();
          }}
          className={cn(
            'scroll-touch min-h-0 flex-1 overscroll-contain px-5 py-8 sm:px-10 md:py-12',
            isHorizontal
              ? 'touch-pan-y flex snap-x snap-mandatory snap-always overflow-x-hidden overflow-y-hidden'
              : 'overflow-y-auto',
          )}
        >
          {pageGroups.map((group, index) => (
            <Fragment key={`page-${index}`}>
              <div
                ref={(element) => {
                  if (!element) pageRefs.current.delete(index);
                  else pageRefs.current.set(index, element);
                }}
                className={cn(
                  'leeto-original font-reading mx-auto max-w-[70ch]',
                  isHorizontal &&
                    'h-full min-w-full shrink-0 snap-start snap-always overflow-y-auto px-4',
                )}
              >
                {group.map(renderBlock)}
              </div>
              {!isHorizontal && index < pageGroups.length - 1 && (
                <div
                  className="text-muted-foreground mx-auto my-10 flex max-w-[70ch] items-center gap-3 text-[11px] tracking-wide uppercase"
                  aria-hidden="true"
                >
                  <span className="bg-border h-px flex-1" />
                  <span>pág. {pages[index]?.number ?? index + 1}</span>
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
            if (isHorizontal) setCurrentPage(findPageIndexForBlock(pages, blockId));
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
