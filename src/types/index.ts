// Modelo de dominio de Leeto (alineado con leeto.md v2.1, sección 6.1).

export type ReadingTheme = 'paper' | 'sepia' | 'graphite' | 'oled';

/** `kinetic` es el lector moderno (valor histórico); `traditional`, el clásico. */
export type ReadingMode = 'kinetic' | 'traditional';

/** Disposición del lector clásico: desplazamiento vertical u horizontal. */
export type ReadingLayout = 'scroll' | 'horizontal';

export type PlaybackState =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'seeking'
  | 'ended'
  | 'error';

export interface TextBlock {
  id: string;
  type: 'text';
  content: string;
  wordCount: number;
  /** HTML semántico saneado del bloque; ausente en libros importados antes de esta versión. */
  html?: string;
  heading?: boolean;
  headingLevel?: number; // 1..6, para derivar la jerarquía del índice.
  page?: number; // PDF: página de origen (1-based), usada por el índice.
}

export interface ImageBlock {
  id: string;
  type: 'image';
  assetId: string;
  caption?: string;
  alt?: string;
}

export type LeetoBlock = TextBlock | ImageBlock;

export interface LeetoChapter {
  index: number; // 0-based
  title: string;
  blocks: LeetoBlock[];
  startPage?: number; // PDF: primera página (1-based) de la sección
}

/** Entrada del índice; apunta siempre a una sección real del libro. */
export interface TocEntry {
  id: string;
  title: string;
  chapterIndex: number;
  blockId?: string;
  children: TocEntry[];
}

export interface LeetoBook {
  id: string; // contentHash (sha256)
  contentHash: string;
  title: string;
  author: string;
  language?: string;
  coverAssetId?: string;
  fileName: string;
  fileSize: number;
  mimeType: string; // application/epub+zip | application/pdf
  saga?: string;
  volumeNumber?: number;
  favorite?: boolean;
  chapters: LeetoChapter[];
  toc?: TocEntry[];
  /** CSS del EPUB, saneado y con ámbito `.leeto-original`. */
  readingCss?: string;
  /** Evita reimportar una y otra vez un EPUB sin HTML semántico ni CSS aprovechable. */
  stylesRefreshedAt?: number;
  totalWordCount: number;
  importedAt: number;
  updatedAt: number;
}

export interface StoredAsset {
  id: string;
  bookId: string;
  kind: 'cover' | 'image' | 'other';
  mimeType: string;
  blob: Blob;
  width?: number;
  height?: number;
  createdAt: number;
}

export type ReadingStatus = 'unread' | 'reading' | 'finished';

export interface ReadingProgress {
  bookId: string;
  chapterIndex: number;
  blockId: string;
  segmentIndex?: number; // subtítulo dentro del bloque; ausente en progresos antiguos
  elapsedMs?: number; // posición dentro del subtítulo; ausente en progresos antiguos
  percentage: number; // 0..100
  updatedAt: number; // epoch ms UTC
  deviceId: string;
  deletedAt?: number; // tombstone para sync; el libro se borró o se marcó como no leído
  status?: ReadingStatus; // estado explícito; el porcentaje es solo una estimación
}

export interface SavedQuote {
  id: string; // uuid
  bookId: string;
  chapterIndex: number;
  blockId: string;
  excerpt: string;
  note?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number; // tombstone para sync
}

/** Raíz de escaneo recordada; el handle solo existe en navegadores con File System Access. */
export interface ScanRoot {
  id: string;
  name: string;
  addedAt: number;
  /** El handle solo existe en navegadores con File System Access. */
  handle?: FileSystemDirectoryHandle;
  bookCount?: number;
  totalSize?: number;
  /** Última sincronización correcta de los libros de esta carpeta. */
  syncedAt?: number;
  origin?: 'picker' | 'native' | 'input';
}

export interface AppSettings {
  id: 'singleton';
  deviceId: string;
  readingTheme: ReadingTheme;
  /** `system` sigue prefers-color-scheme; `manual` usa readingTheme. */
  themeMode?: 'system' | 'manual';
  onboardingCompleted?: boolean;
  fontSize: number;
  /** Tamaño del lector moderno; por defecto el máximo. No se sincroniza (settings v1 intacto). */
  modernFontSize: number;
  lineHeight: number;
  wpm: number;
  playbackSpeed: number;
  kineticTextEnabled: boolean;
  readingMode: ReadingMode;
  readingLayout: ReadingLayout;
  wordsPerPage: number; // 150..800
  focusDimIntensity: number; // 0..1
  imageDurationMs: number; // duración base de imágenes antes de aplicar velocidad
  ttsEnabled: boolean;
  ttsVoiceURI?: string;
  reducedMotion?: 'system' | 'on' | 'off';
  scanRoots?: ScanRoot[];
  syncEnabled: boolean;
  /** Solo carpeta local y Google Drive (preparado); WebDAV y OneDrive quedan fuera. */
  syncProvider?: 'local-folder' | 'gdrive';
  /** Marcas LWW locales de preferencias; no viajan en el sobre. */
  settingsUpdatedAt?: number;
  settingsV2UpdatedAt?: number;
}

/** Preferencias que viajan en el sobre; nunca incluye identidad ni credenciales. */
export interface SyncSettingsValues {
  readingTheme: ReadingTheme;
  themeMode?: 'system' | 'manual';
  fontSize: number;
  lineHeight: number;
  wpm: number;
  playbackSpeed: number;
  kineticTextEnabled: boolean;
  focusDimIntensity: number;
  imageDurationMs: number;
  ttsEnabled: boolean;
  ttsVoiceURI?: string;
  reducedMotion?: 'system' | 'on' | 'off';
  scanRoots?: Array<Omit<ScanRoot, 'handle'>>;
}

/**
 * Preferencias del lector clásico. Viajan aparte de `settings` (v1) para que
 * los dispositivos con v0.1.9, que usan allowlist estricta, sigan aceptando el sobre.
 */
export interface SyncSettingsV2Values {
  readingMode: ReadingMode;
  readingLayout: ReadingLayout;
  wordsPerPage: number;
}

export interface SyncEnvelope {
  schemaVersion: 1;
  updatedAt: number;
  originDeviceId: string;
  devices: Record<string, number>;
  progress: Record<string, ReadingProgress>;
  quotes: Record<string, SavedQuote>;
  libraryRefs?: Record<
    string,
    { id: string; fileName: string; fileSize: number; updatedAt: number }
  >;
  settings?: { updatedAt: number; values: SyncSettingsValues };
  /** Campo opcional: los clientes antiguos lo ignoran sin rechazar el sobre. */
  settingsV2?: { updatedAt: number; values: SyncSettingsV2Values };
}
