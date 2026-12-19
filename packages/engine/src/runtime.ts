/** Running a game outside a browser. Apart from `headless`, which carries no Lua machine. */
export type { EngineInspection } from './inspection/InspectedEngine';
export { STEP_MS } from './loop/GameLoop';
export {
  type HeadlessRun,
  type HeldAction,
  luaSyntaxError,
  runHeadless,
  startHeadless,
} from './runtime/headless';
export * from './runtime/multiplayer';
