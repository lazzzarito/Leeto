import { X } from 'lucide-react';
import StoriesBar from '@/components/player/StoriesBar';
import TocTree from '@/components/player/TocTree';
import { cn } from '@/lib/cn';
import type { TocEntry } from '@/types';

interface TraditionalTocSidebarProps {
  open: boolean;
  entries: TocEntry[];
  activePath: TocEntry[];
  percentage: number;
  onSelect: (entry: TocEntry) => void;
  onClose: () => void;
}

/** Índice persistente en escritorio; se pliega desde la barra superior. */
export default function TraditionalTocSidebar({
  open,
  entries,
  activePath,
  percentage,
  onSelect,
  onClose,
}: TraditionalTocSidebarProps) {
  return (
    <aside
      aria-label="Índice del libro"
      className={cn(
        'bg-reader text-reader border-border/60 hidden w-64 shrink-0 flex-col border-r lg:flex',
        !open && 'lg:hidden',
      )}
    >
      <div className="flex h-12 shrink-0 items-center justify-between px-4">
        <span className="text-sm font-semibold">Índice</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar índice"
          className="hover:bg-muted flex size-7 items-center justify-center rounded-md"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="px-3 pb-3">
        <StoriesBar percentage={percentage} />
      </div>
      {activePath.length > 0 && (
        <p className="text-muted-foreground truncate px-4 pb-2 text-xs">
          {activePath.map((entry) => entry.title).join(' › ')}
        </p>
      )}
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
        <TocTree entries={entries} activePath={activePath} onSelect={onSelect} />
      </nav>
    </aside>
  );
}
