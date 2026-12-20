export type { ApiContext } from './api/ApiContext';
export { LUA_API, type LuaApiEntry, type LuaApiParam } from './api/luaApiTable';
export type {
  ConsoleLevel,
  DisplayEffect,
  EnginePorts,
  GameData,
  GfxBackend,
  SoundPort,
  SysPort,
} from './api/ports';
export { type ApiRegistry, defaultApis } from './api/registry';
export * from './diff/changes';
export * from './diff/decisions';
export * from './diff/lines';
export {
  displayState,
  mergeAccepted,
  type MergeResult,
  mergeWithDoubts,
  type SpriteDoubt,
} from './diff/merge';
export {
  type MergeConflict,
  type MergeSide,
  mergeThreeWay,
  SpritesRenumberedError,
  type ThreeWayMerge,
} from './diff/three-way';
export * from './game/cells';
export * from './game/defaults';
export { EditableGame, type ResizePreview } from './game/EditableGame';
export { exampleGame } from './game/example-game';
export {
  type CodeFile,
  Game,
  LOCAL_ORIGIN,
  type NetPermissionRules,
  type PixelChange,
  type SoundLibraryPart,
  type TileChange,
} from './game/Game';
export { GameMap } from './game/GameMap';
export * from './game/geometry';
export * from './game/keys';
export { openGame } from './game/open';
export { Sheet, type SheetShape } from './game/Sheet';
export { computeSizeReport, GAME_SIZE_CEILING, type SizeReport } from './game/size';
export { bytesToBase64, decodeState, encodeState, type OpenState, openState } from './game/state';
export { applyTutorialAssets, type TutorialAssets } from './game/tutorial-assets';
export { buildFontAtlas, FONT_HEIGHT, FONT_WIDTH } from './gfx/Font';
export { hexToRgb, rgbToHex, WebGl2UnavailableError, WebGlError } from './gfx/glUtils';
export { RecordingBackend } from './gfx/RecordingBackend';
export { WebGL2Backend } from './gfx/WebGL2Backend';
export {
  ACTION_DESCRIPTION_MAX,
  ACTION_LABEL_MAX,
  ACTION_NAME_MAX,
  type ActionDraft,
  type ActionInput,
  type ActionNameIssue,
  actionsUsing,
  canonicalKey,
  type GameAction,
  type KeyboardPlayer,
  MAX_ACTIONS,
  MAX_PLAYERS,
  PAD_CONTROLS,
  type PadControl,
} from './input/actions';
export type { ActionTable } from './input/ActionTable';
export { GAMEPAD_DEADZONE, GamepadSource, isPadControlDown } from './input/GamepadSource';
export type { InputSource } from './input/InputSource';
export { InputState } from './input/InputState';
export { KeyboardSource } from './input/KeyboardSource';
export { PointerSource } from './input/PointerSource';
export { INPUT_PRESET_IDS, INPUT_PRESETS, type InputPresetId } from './input/presets';
export {
  TOUCH_CONTROLS,
  type TouchControl,
  touchControlsOf,
  touchUnreachable,
} from './input/touch-pad';
export { TouchSource } from './input/TouchSource';
export { ConsoleBuffer, type ConsoleEntry, type ConsoleEvent } from './loop/ConsoleBuffer';
export { GameLoop, type LoopDriver, STEP_MS } from './loop/GameLoop';
export { Stats } from './loop/Stats';
export {
  isFromFutureSchema,
  isGameDocument,
  migrateGame,
  MIGRATION_ORIGIN,
  type MigrationReport,
  type MigrationStep,
  type MigrationWarning,
  needsMigration,
  schemaVersionOf,
} from './migrations';
export { LocalNetUi } from './net/LocalNetUi';
export {
  crossLine,
  type LineConditions,
  type LineCounts,
  LocalRoom,
  type RoomClock,
  type RoomMessage,
} from './net/LocalRoom';
export { ALLOW_ALL, type NetPermissions } from './net/NetPermissions';
export type { NetHostOptions, NetInvite, NetUi } from './net/NetUi';
export * from './net/rules';
export type {
  PlayerNumber,
  RelayUsage,
  SessionRole,
  SessionTransport,
  SessionTransportEvents,
} from './net/SessionTransport';
export { SharedTableSession, type TableScalar } from './net/SharedTableSession';
export { Engine, type EngineOptions, type EngineState } from './runtime/Engine';
export type { EngineError, EnginePhase } from './runtime/EngineError';
export { type EngineFault, type FaultListener, isHostBug } from './runtime/EngineFault';
export { chipInstrument, type MidiTrack, type ParsedMidi, readMidi } from './sound/midi';
export { type MidiSong, midiToSong, type MidiTrackReport } from './sound/midi-song';
export * from './sound/model';
export {
  type Bound,
  INSTRUMENT_BOUNDS,
  INSTRUMENT_PRESETS,
  type InstrumentPreset,
  type InstrumentPresetEntry,
  PATTERN_BOUNDS,
  PRESET_FAMILIES,
  type PresetFamily,
} from './sound/presets';
export {
  decodeSample,
  encodeSample,
  MAX_SAMPLE_SECONDS,
  SAMPLE_RATE,
  toSampleBytes,
} from './sound/sample-codec';
export { Sequencer } from './sound/Sequencer';
export { SoundEngine } from './sound/SoundEngine';
export * from './sound/storage';
export { SynthCore } from './sound/SynthCore';
export * from './sound/timeline';
export { type AudioBackend, WebAudioBackend } from './sound/WebAudioBackend';
export type { SynthCommand, SynthEvent } from './sound/worklet/protocol';
export type { Destroyable } from './types';
export { ENGINE_VERSION } from './version';
