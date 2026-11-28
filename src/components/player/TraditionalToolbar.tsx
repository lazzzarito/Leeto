import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  List,
  Maximize,
  Minimize,
  Quote,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { updateSettings, useSettings } from '@/core/db/settings';
import { notifyLocalSyncChange } from '@/core/sync/scheduler';
import { useBackToLibrary } from '@/hooks/useBackToLibrary';
import StoriesBar from '@/components/player/StoriesBar';
import type { ReadingLayout, ReadingMode } from '@/types';

interface TraditionalToolbarProps {
  chapterTitle: string;
  percentage: number;
  sidebarOpen: boolean;
  voiceEnabled: boolean;
  fullscreen: boolean;
  onToggleSidebar: () => void;
  onOpenToc: () => void;
  onQuote: () => void;
  onSettings: () => void;
  onToggleVoice: () => void;
  onToggleFullscreen: () => void;
}

const ITEM_CLASS =
  'flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm outline-none data-[highlighted]:bg-accent';
const RADIO_CLASS =
  'relative flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 pl-9 text-left text-sm outline-none data-[highlighted]:bg-accent';

function persist(patch: Parameters<typeof updateSettings>[0]): void {
  void updateSettings(patch).then(() => notifyLocalSyncChange());
}

/** Barra superior del lector clásico: sustituye los controles del lector moderno. */
export default function TraditionalToolbar({
  chapterTitle,
  percentage,
  sidebarOpen,
  voiceEnabled,
  fullscreen,
  onToggleSidebar,
  onOpenToc,
  onQuote,
  onSettings,
  onToggleVoice,
  onToggleFullscreen,
}: TraditionalToolbarProps) {
  const goBack = useBackToLibrary();
  const settings = useSettings();
  const isTraditional = settings.readingMode === 'traditional';

  return (
    <header className="bg-reader text-reader border-border/60 sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b px-3 md:px-5">
      <button
        type="button"
        onClick={goBack}
        aria-label="Volver a la biblioteca"
        className="hover:bg-muted flex size-9 shrink-0 items-center justify-center rounded-lg"
      >
        <ArrowLeft className="size-5" aria-hidden="true" />
      </button>
      <span className="min-w-0 flex-1 truncate text-sm font-medium" title={chapterTitle}>
        {chapterTitle}
      </span>

      <div className="hidden w-24 sm:block">
        <StoriesBar percentage={percentage} />
      </div>

      <button
        type="button"
        onClick={onToggleSidebar}
        aria-label={sidebarOpen ? 'Ocultar índice' : 'Mostrar índice'}
        aria-pressed={sidebarOpen}
        className="hover:bg-muted hidden size-9 shrink-0 items-center justify-center rounded-lg lg:flex"
      >
        <List className="size-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onOpenToc}
        aria-label="Abrir índice"
        className="hover:bg-muted flex size-9 shrink-0 items-center justify-center rounded-lg lg:hidden"
      >
        <List className="size-5" aria-hidden="true" />
      </button>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label="Opciones de lectura"
            className="hover:bg-muted inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-sm"
          >
            <SlidersHorizontal className="size-5" aria-hidden="true" />
            <span className="hidden md:inline">Opciones</span>
            <ChevronDown className="hidden size-3.5 md:inline" aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="bg-popover text-popover-foreground z-[70] max-h-[80dvh] w-64 origin-[var(--radix-dropdown-menu-content-transform-origin)] overflow-y-auto rounded-lg border border-border p-2 shadow-xl data-[state=open]:animate-[leeto-pop-in_160ms_ease-out] data-[state=closed]:animate-[leeto-pop-out_120ms_ease-in]"
          >
            <DropdownMenu.Label className="text-muted-foreground px-3 pt-1 pb-1 text-xs font-medium">
              Estilo
            </DropdownMenu.Label>
            <DropdownMenu.RadioGroup
              value={settings.readingMode}
              onValueChange={(value) => persist({ readingMode: value as ReadingMode })}
            >
              <DropdownMenu.RadioItem value="kinetic" className={RADIO_CLASS}>
                <DropdownMenu.ItemIndicator className="absolute left-3">
                  <Check className="size-4" aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
                Moderno
              </DropdownMenu.RadioItem>
              <DropdownMenu.RadioItem value="traditional" className={RADIO_CLASS}>
                <DropdownMenu.ItemIndicator className="absolute left-3">
                  <Check className="size-4" aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
                Clásico
              </DropdownMenu.RadioItem>
            </DropdownMenu.RadioGroup>
            {isTraditional && (
              <>
                <DropdownMenu.Separator className="bg-border my-1 h-px" />
                <DropdownMenu.Label className="text-muted-foreground px-3 pt-1 pb-1 text-xs font-medium">
                  Vista del lector clásico
                </DropdownMenu.Label>
                <DropdownMenu.RadioGroup
                  value={settings.readingLayout}
                  onValueChange={(value) => persist({ readingLayout: value as ReadingLayout })}
                >
                  <DropdownMenu.RadioItem value="scroll" className={RADIO_CLASS}>
                    <DropdownMenu.ItemIndicator className="absolute left-3">
                      <Check className="size-4" aria-hidden="true" />
                    </DropdownMenu.ItemIndicator>
                    Vertical
                  </DropdownMenu.RadioItem>
                  <DropdownMenu.RadioItem value="horizontal" className={RADIO_CLASS}>
                    <DropdownMenu.ItemIndicator className="absolute left-3">
                      <Check className="size-4" aria-hidden="true" />
                    </DropdownMenu.ItemIndicator>
                    Horizontal
                  </DropdownMenu.RadioItem>
                </DropdownMenu.RadioGroup>
              </>
            )}
            <DropdownMenu.Separator className="bg-border my-1 h-px" />
            <DropdownMenu.Item className={ITEM_CLASS} onSelect={onQuote}>
              <Quote className="size-4" aria-hidden="true" />
              Guardar cita
            </DropdownMenu.Item>
            <DropdownMenu.Item className={`${ITEM_CLASS} hidden lg:flex`} onSelect={onToggleSidebar}>
              <List className="size-4" aria-hidden="true" />
              {sidebarOpen ? 'Ocultar índice' : 'Mostrar índice'}
            </DropdownMenu.Item>
            <DropdownMenu.Item className={ITEM_CLASS} onSelect={onToggleVoice}>
              {voiceEnabled ? (
                <Volume2 className="size-4" aria-hidden="true" />
              ) : (
                <VolumeX className="size-4" aria-hidden="true" />
              )}
              {voiceEnabled ? 'Detener voz' : 'Leer en voz alta'}
            </DropdownMenu.Item>
            <DropdownMenu.Item className={ITEM_CLASS} onSelect={onSettings}>
              <SlidersHorizontal className="size-4" aria-hidden="true" />
              Ajustes de lectura
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      <button
        type="button"
        onClick={onToggleFullscreen}
        aria-label={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
        className="hover:bg-muted flex size-9 shrink-0 items-center justify-center rounded-lg"
      >
        {fullscreen ? (
          <Minimize className="size-5" aria-hidden="true" />
        ) : (
          <Maximize className="size-5" aria-hidden="true" />
        )}
      </button>
    </header>
  );
}
