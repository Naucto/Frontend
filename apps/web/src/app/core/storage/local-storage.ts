/** Typed, try/catch-wrapped localStorage access. Never store tokens here. */
export const STORAGE_KEYS = {
  theme: 'naucto.theme',
  reduceMotion: 'naucto.reduce-motion',
  showFps: 'naucto.show-fps',
  screenVeil: 'naucto.screen-veil',
  editorReferenceOpen: 'naucto.editor.reference-open',
  editorViewerWidth: 'naucto.editor.viewer-width',
  editorPrefs: 'naucto.editor',
  editorVisit: 'naucto.editor.visit',
  /** What a page closed with and could not send, for the next time its game opens here. */
  editorUnsent: 'naucto.editor.unsent',
  docsCollapsed: 'naucto.docs.collapsed',
  padLayout: 'naucto.pad-layout',
  howToPlayOpen: 'naucto.how-to-play-open',
  oauthState: 'naucto.oauth.state',
  pkceVerifier: 'naucto.oauth.verifier',
  webglAnnounced: 'naucto.webgl-announced',
  /** Whether a session was open last time, and nothing of it: only spares visitors a request. */
  hasSession: 'naucto.has-session',
  staleChunkReloadAt: 'naucto.stale-chunk-reload-at',
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

export function readJson<T>(key: StorageKey, fallback: T, storage: Storage = localStorage): T {
  try {
    const raw = storage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeJson(key: StorageKey, value: unknown, storage: Storage = localStorage): void {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota or private mode */
  }
}

export function remove(key: StorageKey, storage: Storage = localStorage): void {
  try {
    storage.removeItem(key);
  } catch {
    /* ignore */
  }
}
