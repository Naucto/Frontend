import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';

import { readJson, STORAGE_KEYS, writeJson } from '../storage/local-storage';

interface EditorPrefs {
  autoRun: boolean;
  soundSnap: boolean;
  /** Whether a canvas driven from the keyboard shows the panel of its keys. */
  keyHelp: boolean;
}

const load = (): EditorPrefs => ({
  autoRun: true,
  soundSnap: true,
  keyHelp: true,
  ...readJson<Partial<EditorPrefs>>(STORAGE_KEYS.editorPrefs, {}),
});

/** The editor's preferences, kept per browser: its defaults, set in Settings › Editor, and the
 * panel of keys a canvas shows, which K and the panel itself fold. */
export const EditorPrefsStore = signalStore(
  { providedIn: 'root' },
  withState<EditorPrefs>(load),
  withMethods((store) => {
    const save = (): void => {
      writeJson(STORAGE_KEYS.editorPrefs, {
        autoRun: store.autoRun(),
        soundSnap: store.soundSnap(),
        keyHelp: store.keyHelp(),
      });
    };
    return {
      setAutoRun(autoRun: boolean): void {
        patchState(store, { autoRun });
        save();
      },
      setSoundSnap(soundSnap: boolean): void {
        patchState(store, { soundSnap });
        save();
      },
      setKeyHelp(keyHelp: boolean): void {
        patchState(store, { keyHelp });
        save();
      },
    };
  }),
);
