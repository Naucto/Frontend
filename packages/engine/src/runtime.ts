/** Running a game outside a browser. Apart from `headless`, which carries no Lua machine. */
export { STEP_MS } from './loop/GameLoop';
export type { EngineInspection } from './runtime/Engine';
export {
  type HeadlessRun,
  type HeldAction,
  luaSyntaxError,
  runHeadless,
  startHeadless,
} from './runtime/headless';
export * from './runtime/multiplayer';
