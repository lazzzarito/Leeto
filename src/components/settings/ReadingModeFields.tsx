import { updateSettings, useSettings } from '@/core/db/settings';
import { notifyLocalSyncChange } from '@/core/sync/scheduler';
import { cn } from '@/lib/cn';
import type { ReadingLayout, ReadingMode } from '@/types';

const OPTION_CLASS =
  'flex-1 rounded-md px-2 py-1.5 text-center text-xs font-medium transition-colors';

function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 text-xs">
      <span className="text-muted-foreground font-medium">{label}</span>
      <div
        role="group"
        aria-label={label}
        className="bg-muted flex gap-1 rounded-lg p-1"
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              OPTION_CLASS,
              value === option.value
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Persiste una preferencia de lectura y avisa al sincronizador. */
function persist(patch: Parameters<typeof updateSettings>[0]): void {
  void updateSettings(patch).then(() => notifyLocalSyncChange());
}

export function ReadingModeField() {
  const settings = useSettings();
  return (
    <SegmentedControl<ReadingMode>
      label="Estilo"
      value={settings.readingMode}
      options={[
        { value: 'kinetic', label: 'Moderno' },
        { value: 'traditional', label: 'Clásico' },
      ]}
      onChange={(readingMode) => persist({ readingMode })}
    />
  );
}

export function ReadingLayoutField() {
  const settings = useSettings();
  return (
    <SegmentedControl<ReadingLayout>
      label="Vista del lector clásico"
      value={settings.readingLayout}
      options={[
        { value: 'scroll', label: 'Vertical' },
        { value: 'horizontal', label: 'Horizontal' },
      ]}
      onChange={(readingLayout) => persist({ readingLayout })}
    />
  );
}

export function WordsPerPageField() {
  const settings = useSettings();
  return (
    <label className="flex flex-col gap-1.5 text-xs">
      <span className="text-muted-foreground font-medium">
        Palabras por página <span className="text-foreground">· {settings.wordsPerPage}</span>
      </span>
      <input
        type="range"
        min={150}
        max={800}
        step={50}
        value={settings.wordsPerPage}
        onChange={(event) => persist({ wordsPerPage: Number(event.target.value) })}
        className="accent-primary h-9 w-full"
      />
    </label>
  );
}
