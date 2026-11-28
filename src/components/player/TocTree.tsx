import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import type { TocEntry } from '@/types';

interface TocTreeProps {
  entries: TocEntry[];
  /** Ruta activa (de la raíz a la entrada actual); se resalta y se auto-expande. */
  activePath: TocEntry[];
  onSelect: (entry: TocEntry) => void;
  className?: string;
}

/** Árbol del índice compartido por el drawer y la sidebar del lector clásico. */
export default function TocTree({
  entries,
  activePath,
  onSelect,
  className,
}: TocTreeProps) {
  const activeIds = useMemo(() => new Set(activePath.map((entry) => entry.id)), [activePath]);
  const activeId = activePath[activePath.length - 1]?.id;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(activeIds));
  const activeButtonRef = useRef<HTMLButtonElement | null>(null);
  const pathKey = activePath.map((entry) => entry.id).join('|');

  useEffect(() => {
    setExpanded(new Set(activeIds));
    // pathKey evita reabrir el árbol en cada tick del reproductor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);

  useEffect(() => {
    setExpanded((previous) => {
      const next = new Set(previous);
      for (const entry of activePath) next.add(entry.id);
      return next;
    });
    // pathKey evita reabrir el árbol en cada tick del reproductor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathKey]);

  // Mantiene visible la entrada activa sin desplazar el lector: solo se mueve
  // el primer contenedor con scroll propio (sidebar o drawer).
  useLayoutEffect(() => {
    const button = activeButtonRef.current;
    let parent = button?.parentElement;
    if (!button || !parent) return;
    while (parent) {
      const overflow = window.getComputedStyle(parent).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') {
        const item = button.getBoundingClientRect();
        const view = parent.getBoundingClientRect();
        if (item.top < view.top) parent.scrollTop -= view.top - item.top + 8;
        else if (item.bottom > view.bottom) parent.scrollTop += item.bottom - view.bottom + 8;
        return;
      }
      parent = parent.parentElement;
    }
  }, [activeId, pathKey, expanded]);

  const toggle = (id: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNode = (entry: TocEntry): React.ReactNode => {
    const hasChildren = entry.children.length > 0;
    const isOpen = hasChildren && expanded.has(entry.id);
    const isActive = entry.id === activeId;
    const isOnPath = activeIds.has(entry.id);

    return (
      <li key={entry.id}>
        <div className="flex items-center gap-1">
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggle(entry.id)}
              aria-label={isOpen ? `Contraer ${entry.title}` : `Expandir ${entry.title}`}
              aria-expanded={isOpen}
              className="text-muted-foreground hover:bg-muted flex size-7 shrink-0 items-center justify-center rounded-md"
            >
              {isOpen ? (
                <ChevronDown className="size-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-4" aria-hidden="true" />
              )}
            </button>
          ) : (
            <span className="size-5 shrink-0" aria-hidden="true" />
          )}
          <button
            type="button"
            ref={isActive ? activeButtonRef : undefined}
            onClick={() => onSelect(entry)}
            aria-current={isActive ? 'true' : undefined}
            className={cn(
              'hover:bg-muted flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left text-sm',
              isActive && 'bg-accent text-accent-foreground font-medium',
              !isActive && isOnPath && 'text-foreground font-medium',
            )}
          >
            {isActive && (
              <span className="bg-primary size-1.5 shrink-0 rounded-full" aria-hidden="true" />
            )}
            <span className="min-w-0 truncate">{entry.title}</span>
          </button>
        </div>
        {hasChildren && isOpen && (
          <ul className="ml-2 border-border space-y-0.5 border-l pl-1">
            {entry.children.map(renderNode)}
          </ul>
        )}
      </li>
    );
  };

  return (
    <ul className={cn('space-y-0.5', className)}>
      {entries.map(renderNode)}
    </ul>
  );
}
