import { useMemo } from 'react';
import ResponsiveDialog from '@/components/ui/ResponsiveDialog';
import StoriesBar from '@/components/player/StoriesBar';
import TocTree from '@/components/player/TocTree';
import type { PlayerClip } from '@/core/player/state';
import {
  ensureToc,
  findActiveTocPath,
  findClipIndexForTocEntry,
} from '@/core/player/toc';
import type { LeetoChapter, TocEntry } from '@/types';

interface TocDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chapters: LeetoChapter[];
  toc?: TocEntry[];
  clips: PlayerClip[];
  activeClipIndex: number;
  percentage?: number;
  onSeek: (clipIndex: number) => void;
}

export default function TocDrawer({
  open,
  onOpenChange,
  chapters,
  toc,
  clips,
  activeClipIndex,
  percentage = 0,
  onSeek,
}: TocDrawerProps) {
  const entries = useMemo(() => ensureToc({ chapters, toc }), [chapters, toc]);
  const activeClip = clips[activeClipIndex];
  const activePath = useMemo(
    () => findActiveTocPath(entries, activeClip, chapters),
    [entries, activeClip, chapters],
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Índice"
      description="Salta a cualquier sección del libro."
    >
      <nav aria-label="Índice del libro" className="space-y-3 pb-8">
        <div className="bg-muted/50 rounded-xl border border-border/60 p-3">
          <div className="mb-2 flex items-baseline justify-between gap-3 text-xs">
            <span className="text-muted-foreground truncate">
              {activeClip
                ? `Capítulo ${activeClip.chapterIndex + 1} · ${
                    activeClip.block.type === 'text'
                      ? `fragmento ${activeClip.segmentIndex + 1} de ${activeClip.segmentCount}`
                      : 'imagen'
                  }`
                : 'Todavía no has empezado'}
            </span>
            <span className="text-primary shrink-0 font-semibold tabular-nums">
              {Math.round(percentage)}%
            </span>
          </div>
          <StoriesBar percentage={percentage} />
        </div>
        {activePath.length > 0 && (
          <p className="text-muted-foreground truncate text-xs">
            {activePath.map((entry) => entry.title).join(' › ')}
          </p>
        )}
        <TocTree
          entries={entries}
          activePath={activePath}
          onSelect={(entry) => {
            onSeek(findClipIndexForTocEntry(entry, clips));
            onOpenChange(false);
          }}
        />
      </nav>
    </ResponsiveDialog>
  );
}
