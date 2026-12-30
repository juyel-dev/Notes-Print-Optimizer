/**
 * "Remember my settings": the processing and layout choices a student makes (preset, paper, grid, margins...)
 * are kept in this browser's localStorage so the next visit starts where the last one ended.
 *
 * What is deliberately NOT saved, because it belongs to one document and would surprise the next one:
 * banner crop %, header title, excluded / keep-original pages, manual white-box regions, files.
 *
 * Everything read back is untrusted (old versions, hand-edited, corrupted): every field is validated on its
 * own and an invalid field falls back to the default instead of poisoning the rest. Nothing leaves the device.
 */
import type {
  GridFormat,
  LayoutConfig,
  Orientation,
  PaperSize,
  PresetMode,
  ProcessingParameters,
} from '../optimizer/types';
import { ParameterGenerator } from '../optimizer/parameterGenerator';
import { DEFAULT_PROCESSING_TOGGLES, type ProcessingToggleState } from './types';
import { initialLayoutConfig } from './workflowReducer';
import { pickLayoutPrefs, type LayoutPrefs } from './layoutPrefs';

export const SETTINGS_STORAGE_KEY = 'npo.settings.v1';
const SETTINGS_VERSION = 1;

export const PRESET_LABELS: Record<PresetMode, string> = {
  AUTO_ADAPTIVE: 'Auto Adaptive',
  PW_DARK_SLIDE: 'Dark Slide',
  LIGHT_HANDWRITTEN: 'Light Handwritten',
  SCREENSHOT_PRINT: 'Screenshot Print',
  INK_SAVER_EXTREME: 'Ink Saver Extreme',
  DIAGRAM_HIGH_CONTRAST: 'Diagram Hi-Contrast',
};

const PRESETS = Object.keys(PRESET_LABELS) as PresetMode[];
const GRID_FORMATS = Object.keys({
  '1x1': 1, '2x1': 1, '1x2': 1, '2x2': 1, '2x3': 1, '2x4': 1, '2x5': 1, '3x3': 1, original: 1,
  '2up': 1, '4up': 1, '6up': 1, '8up': 1, '10up': 1,
} satisfies Record<GridFormat, 1>) as GridFormat[];
const PAPER_SIZES: PaperSize[] = ['A4', 'LETTER', 'LEGAL'];
const ORIENTATIONS: Orientation[] = ['PORTRAIT', 'LANDSCAPE', 'AUTO'];
const INVERT_MODES: ProcessingParameters['invertMode'][] = ['smart', 'simple', 'none'];
const STROKE_MODES = ['none', 'normal', 'strong'] as const;
const DILATION_SIZES = [0, 3, 5, 7];
const TOGGLE_KEYS = Object.keys(DEFAULT_PROCESSING_TOGGLES) as Array<keyof ProcessingToggleState>;

/** Processing parameters that are standing preferences (no per-document banner crop). */
export type PersistedParams = Omit<ProcessingParameters, 'bannerCropTopPct' | 'bannerCropBottomPct'>;

export interface SavedSettings {
  params?: Partial<PersistedParams>;
  toggles?: Partial<ProcessingToggleState>;
  layout?: Partial<LayoutPrefs>;
}

/* ---------------------------- validation ---------------------------- */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T>(v: unknown, list: readonly T[]): T | undefined => (list.includes(v as T) ? (v as T) : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const num = (v: unknown, min: number, max: number, integer = false): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max && (!integer || Number.isInteger(v)) ? v : undefined;

function put<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) target[key] = value;
}

function sanitizeParams(raw: unknown): Partial<PersistedParams> {
  const out: Partial<PersistedParams> = {};
  if (!isObj(raw)) return out;
  put(out, 'preset', oneOf(raw.preset, PRESETS));
  put(out, 'invertMode', oneOf(raw.invertMode, INVERT_MODES));
  put(out, 'smartColorMapping', bool(raw.smartColorMapping));
  put(out, 'backgroundWhiteningThreshold', num(raw.backgroundWhiteningThreshold, 200, 255));
  put(out, 'contrastEnhancement', num(raw.contrastEnhancement, 0, 100));
  put(out, 'sharpenAmount', num(raw.sharpenAmount, 0, 100));
  put(out, 'denoiseAmount', num(raw.denoiseAmount, 0, 100));
  put(out, 'autoTrimMargins', bool(raw.autoTrimMargins));
  put(out, 'binaizationThreshold', num(raw.binaizationThreshold, 0, 255, true));
  put(out, 'outputQuality', num(raw.outputQuality, 0.5, 1));
  put(out, 'strokeEnhancement', oneOf(raw.strokeEnhancement, STROKE_MODES));
  put(out, 'dilationKernelSize', oneOf(raw.dilationKernelSize, DILATION_SIZES));
  put(out, 'autoWhiteBoxFix', bool(raw.autoWhiteBoxFix));
  return out;
}

function sanitizeToggles(raw: unknown): Partial<ProcessingToggleState> {
  const out: Partial<ProcessingToggleState> = {};
  if (!isObj(raw)) return out;
  for (const key of TOGGLE_KEYS) put(out, key, bool(raw[key]));
  return out;
}

function sanitizeLayout(raw: unknown): Partial<LayoutPrefs> {
  const out: Partial<LayoutPrefs> = {};
  if (!isObj(raw)) return out;
  put(out, 'gridFormat', oneOf(raw.gridFormat, GRID_FORMATS));
  put(out, 'paperSize', oneOf(raw.paperSize, PAPER_SIZES));
  put(out, 'orientation', oneOf(raw.orientation, ORIENTATIONS));
  put(out, 'innerMarginMm', num(raw.innerMarginMm, 0, 20));
  put(out, 'showSlideBorders', bool(raw.showSlideBorders));
  put(out, 'showPageNumbers', bool(raw.showPageNumbers));
  if (isObj(raw.outerMarginMm)) {
    const m = raw.outerMarginMm;
    const margins = { top: num(m.top, 0, 40), left: num(m.left, 0, 40), right: num(m.right, 0, 40), bottom: num(m.bottom, 0, 40) };
    // margins only make sense as a set: one bad side invalidates the whole block (default margins are safer than a mix)
    if (Object.values(margins).every((v) => v !== undefined)) out.outerMarginMm = margins as LayoutConfig['outerMarginMm'];
  }
  return out;
}

const isEmpty = (s: SavedSettings) => !Object.values(s).some((part) => part && Object.keys(part).length > 0);

/** Validates untrusted data. Returns only the fields that passed; empty object when nothing is usable. */
export function sanitizeSavedSettings(raw: unknown): SavedSettings {
  if (!isObj(raw) || raw.v !== SETTINGS_VERSION) return {};
  const settings: SavedSettings = {
    params: sanitizeParams(raw.params),
    toggles: sanitizeToggles(raw.toggles),
    layout: sanitizeLayout(raw.layout),
  };
  return isEmpty(settings) ? {} : settings;
}

/* ------------------------- state <-> settings ------------------------- */

export interface SettingsSource {
  masterParams: ProcessingParameters;
  processingToggles: ProcessingToggleState;
  layoutConfig: LayoutConfig;
}

export function extractSavedSettings(source: SettingsSource): SavedSettings {
  const { bannerCropTopPct: _top, bannerCropBottomPct: _bottom, ...params } = source.masterParams;
  void _top;
  void _bottom;
  return { params, toggles: { ...source.processingToggles }, layout: pickLayoutPrefs(source.layoutConfig) };
}

export function defaultSettingsSource(): SettingsSource {
  return {
    masterParams: ParameterGenerator.getPresetParameters('AUTO_ADAPTIVE'),
    processingToggles: { ...DEFAULT_PROCESSING_TOGGLES },
    layoutConfig: { ...initialLayoutConfig },
  };
}

/** True when the user's choices are exactly the app defaults (nothing worth remembering). */
export function isDefaultSettings(source: SettingsSource): boolean {
  return JSON.stringify(extractSavedSettings(source)) === JSON.stringify(extractSavedSettings(defaultSettingsSource()));
}

/** Layers validated saved settings over the current state. Missing fields keep their current/default value. */
export function applySavedSettings(saved: SavedSettings, current: SettingsSource): SettingsSource {
  const preset = saved.params?.preset ?? current.masterParams.preset;
  return {
    // preset defaults first (they carry the per-document banner crop = 0), then the user's own values on top
    masterParams: { ...ParameterGenerator.getPresetParameters(preset), ...saved.params, preset },
    processingToggles: { ...current.processingToggles, ...saved.toggles },
    layoutConfig: { ...current.layoutConfig, ...saved.layout },
  };
}

/** Short human summary of what differs from the defaults, e.g. "Dark Slide preset, A4, 2x3". Empty when nothing. */
export function describeSavedSettings(source: SettingsSource): string {
  const defaults = defaultSettingsSource();
  const parts: string[] = [];
  if (source.masterParams.preset !== defaults.masterParams.preset) parts.push(`${PRESET_LABELS[source.masterParams.preset]} preset`);
  if (source.layoutConfig.paperSize !== defaults.layoutConfig.paperSize) parts.push(source.layoutConfig.paperSize);
  if (source.layoutConfig.gridFormat !== defaults.layoutConfig.gridFormat) parts.push(source.layoutConfig.gridFormat);
  if (source.layoutConfig.orientation !== defaults.layoutConfig.orientation) parts.push(source.layoutConfig.orientation.toLowerCase());
  // "custom tuning" = the user moved something away from what their chosen preset ships with
  const presetBase = extractSavedSettings({ ...source, masterParams: ParameterGenerator.getPresetParameters(source.masterParams.preset) });
  const mine = extractSavedSettings(source);
  const tuned =
    JSON.stringify(mine.params) !== JSON.stringify(presetBase.params) ||
    JSON.stringify(source.processingToggles) !== JSON.stringify(defaults.processingToggles);
  if (tuned) parts.push('custom tuning');
  if (JSON.stringify(source.layoutConfig.outerMarginMm) !== JSON.stringify(defaults.layoutConfig.outerMarginMm)) parts.push('custom margins');
  return parts.join(', ');
}

/* ------------------------------ storage ------------------------------ */

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // access itself can throw (blocked storage)
  }
}

/** Reads and validates saved settings. null when none / unusable / storage unavailable. Never throws. */
export function readSavedSettings(storage: StorageLike | null = defaultStorage()): SavedSettings | null {
  try {
    const text = storage?.getItem(SETTINGS_STORAGE_KEY);
    if (!text) return null;
    const settings = sanitizeSavedSettings(JSON.parse(text));
    return isEmpty(settings) ? null : settings;
  } catch {
    return null;
  }
}

/** Persists the user's choices, or removes the key when they equal the defaults. Never throws. */
export function writeSavedSettings(source: SettingsSource, storage: StorageLike | null = defaultStorage()): void {
  try {
    if (!storage) return;
    if (isDefaultSettings(source)) {
      storage.removeItem(SETTINGS_STORAGE_KEY);
      return;
    }
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ v: SETTINGS_VERSION, ...extractSavedSettings(source) }));
  } catch {
    /* quota / blocked storage: remembering is a convenience, never an error */
  }
}

export function clearSavedSettings(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(SETTINGS_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
