import { useAssetUrl } from '@/hooks/useAssetUrl';
import { cn } from '@/lib/cn';

interface ReelBackdropProps {
  coverAssetId?: string;
  animate: boolean;
}

/** Portada desenfocada a pantalla completa, con velo oscuro para que el subtítulo mande. */
export default function ReelBackdrop({ coverAssetId, animate }: ReelBackdropProps) {
  const coverUrl = useAssetUrl(coverAssetId);
  if (!coverUrl) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden" aria-hidden="true">
      {/* El contenedor hace overscan: así el desenfoque no deja bordes sin imagen. */}
      <div className={cn('absolute inset-0 scale-110', animate && 'reel-backdrop-drift')}>
        <img
          src={coverUrl}
          alt=""
          className="size-full object-cover object-center opacity-70 blur-md saturate-75"
        />
      </div>
      <div className="reel-backdrop-tint absolute inset-0 bg-black/55" />
      <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-black/70" />
    </div>
  );
}
