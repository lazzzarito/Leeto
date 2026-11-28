/** Claves de preferencias que viajan en cada versión del sobre. */

export const SYNC_SETTINGS_V1_KEYS = new Set([
  'readingTheme',
  'themeMode',
  'fontSize',
  'lineHeight',
  'wpm',
  'playbackSpeed',
  'kineticTextEnabled',
  'focusDimIntensity',
  'imageDurationMs',
  'ttsEnabled',
  'ttsVoiceURI',
  'reducedMotion',
  'scanRoots',
]);

/**
 * Claves del lector clásico: van en un campo separado para no romper la
 * allowlist estricta de `settings` en dispositivos con v0.1.9.
 */
export const ALLOWED_SYNC_SETTINGS_V2_KEYS = new Set([
  'readingMode',
  'readingLayout',
  'wordsPerPage',
]);
