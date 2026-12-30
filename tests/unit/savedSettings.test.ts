import { describe, it, expect, vi } from 'vitest';
import {
  SETTINGS_STORAGE_KEY,
  applySavedSettings,
  clearSavedSettings,
  defaultSettingsSource,
  describeSavedSettings,
  extractSavedSettings,
  isDefaultSettings,
  readSavedSettings,
  sanitizeSavedSettings,
  writeSavedSettings,
  type SettingsSource,
} from '../../lib/workflow/savedSettings';
import { ParameterGenerator } from '../../lib/optimizer/parameterGenerator';
import { workflowReducer, initialState } from '../../lib/workflow/workflowReducer';

class MemStorage {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}

function customised(): SettingsSource {
  const d = defaultSettingsSource();
  return {
    masterParams: { ...ParameterGenerator.getPresetParameters('PW_DARK_SLIDE'), sharpenAmount: 40, bannerCropTopPct: 12 },
    processingToggles: { ...d.processingToggles, sharpen: true },
    layoutConfig: {
      ...d.layoutConfig,
      paperSize: 'LETTER',
      gridFormat: '2x3',
      orientation: 'LANDSCAPE',
      outerMarginMm: { top: 4, left: 12, right: 3, bottom: 4 }, // e.g. extra left margin for hole punching
      showPageNumbers: true,
      headerTitle: 'Physics - Chapter 4',
    },
  };
}

describe('defaults are not worth remembering', () => {
  it('default settings are detected as default and never create a storage entry', () => {
    const s = new MemStorage();
    expect(isDefaultSettings(defaultSettingsSource())).toBe(true);
    writeSavedSettings(defaultSettingsSource(), s);
    expect(s.map.size).toBe(0);
  });

  it('going back to defaults removes the entry (Reset really forgets)', () => {
    const s = new MemStorage();
    writeSavedSettings(customised(), s);
    expect(s.map.has(SETTINGS_STORAGE_KEY)).toBe(true);
    writeSavedSettings(defaultSettingsSource(), s);
    expect(s.map.has(SETTINGS_STORAGE_KEY)).toBe(false);
  });
});

describe('round trip', () => {
  it('restores the user choices exactly', () => {
    const s = new MemStorage();
    const source = customised();
    writeSavedSettings(source, s);
    const saved = readSavedSettings(s)!;
    const restored = applySavedSettings(saved, defaultSettingsSource());
    expect(restored.masterParams.preset).toBe('PW_DARK_SLIDE');
    expect(restored.masterParams.sharpenAmount).toBe(40);
    expect(restored.processingToggles.sharpen).toBe(true);
    expect(restored.layoutConfig.paperSize).toBe('LETTER');
    expect(restored.layoutConfig.gridFormat).toBe('2x3');
    expect(restored.layoutConfig.orientation).toBe('LANDSCAPE');
    expect(restored.layoutConfig.outerMarginMm).toEqual({ top: 4, left: 12, right: 3, bottom: 4 });
    expect(restored.layoutConfig.showPageNumbers).toBe(true);
  });

  it('never stores or restores per-document values (banner crop, header title)', () => {
    const s = new MemStorage();
    writeSavedSettings(customised(), s);
    const raw = s.getItem(SETTINGS_STORAGE_KEY)!;
    expect(raw).not.toMatch(/bannerCrop|headerTitle|Physics/);
    const restored = applySavedSettings(readSavedSettings(s)!, defaultSettingsSource());
    expect(restored.masterParams.bannerCropTopPct).toBe(ParameterGenerator.getPresetParameters('PW_DARK_SLIDE').bannerCropTopPct);
    expect(restored.layoutConfig.headerTitle).toBe('');
  });

  it('missing fields keep their current value', () => {
    const current = customised();
    const out = applySavedSettings({ layout: { paperSize: 'LEGAL' } }, current);
    expect(out.layoutConfig.paperSize).toBe('LEGAL');
    expect(out.layoutConfig.gridFormat).toBe('2x3');
    expect(out.masterParams.preset).toBe('PW_DARK_SLIDE');
  });
});

describe('stored data is untrusted', () => {
  const stored = (obj: unknown) => { const s = new MemStorage(); s.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(obj)); return s; };

  it('drops each invalid field on its own and keeps the valid ones', () => {
    const s = stored({
      v: 1,
      params: { preset: 'EVIL', sharpenAmount: 9999, contrastEnhancement: 55, invertMode: 'maybe', dilationKernelSize: 4, outputQuality: 0.2 },
      toggles: { sharpen: 'yes', contrast: true },
      layout: { gridFormat: '9x9', paperSize: 'LEGAL', orientation: 'SIDEWAYS', innerMarginMm: -3, showSlideBorders: true },
    });
    expect(readSavedSettings(s)).toEqual({
      params: { contrastEnhancement: 55 },
      toggles: { contrast: true },
      layout: { paperSize: 'LEGAL', showSlideBorders: true },
    });
  });

  it('margins are all-or-nothing', () => {
    const bad = readSavedSettings(stored({ v: 1, layout: { paperSize: 'A4', outerMarginMm: { top: 1, left: 2, right: 3, bottom: 'x' } } }));
    expect(bad?.layout).toEqual({ paperSize: 'A4' });
    const good = readSavedSettings(stored({ v: 1, layout: { outerMarginMm: { top: 1, left: 2, right: 3, bottom: 4 } } }));
    expect(good?.layout?.outerMarginMm).toEqual({ top: 1, left: 2, right: 3, bottom: 4 });
  });

  it.each([
    ['wrong version', { v: 2, params: { sharpenAmount: 10 } }],
    ['no version', { params: { sharpenAmount: 10 } }],
    ['array', [1, 2]],
    ['null', null],
    ['nothing usable', { v: 1, params: { preset: 'EVIL' }, toggles: {}, layout: {} }],
  ])('returns null for %s', (_name, value) => {
    expect(readSavedSettings(stored(value))).toBeNull();
  });

  it('returns null for corrupted JSON and for empty storage', () => {
    const s = new MemStorage();
    s.setItem(SETTINGS_STORAGE_KEY, '{not json');
    expect(readSavedSettings(s)).toBeNull();
    expect(readSavedSettings(new MemStorage())).toBeNull();
  });

  it('ignores unknown keys and cannot pollute prototypes', () => {
    const polluted = '{"v":1,"params":{"sharpenAmount":20,"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}},"__proto__":{"polluted":true},"extra":1}';
    const s = new MemStorage();
    s.setItem(SETTINGS_STORAGE_KEY, polluted);
    const out = readSavedSettings(s);
    expect(out).toEqual({ params: { sharpenAmount: 20 }, toggles: {}, layout: {} });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(sanitizeSavedSettings(JSON.parse(polluted))).not.toHaveProperty('extra');
  });

  it('never throws when storage is blocked or full', () => {
    const boom = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(readSavedSettings(boom)).toBeNull();
    expect(() => writeSavedSettings(customised(), boom)).not.toThrow();
    expect(() => clearSavedSettings(boom)).not.toThrow();
    expect(readSavedSettings(null)).toBeNull();
    expect(() => writeSavedSettings(customised(), null)).not.toThrow();
  });
});

describe('describeSavedSettings', () => {
  it('is empty for defaults and lists only what differs', () => {
    expect(describeSavedSettings(defaultSettingsSource())).toBe('');
    const d = defaultSettingsSource();
    expect(describeSavedSettings({ ...d, masterParams: ParameterGenerator.getPresetParameters('PW_DARK_SLIDE') })).toBe('Dark Slide preset');
    expect(describeSavedSettings({ ...d, layoutConfig: { ...d.layoutConfig, paperSize: 'LETTER', gridFormat: '2x3' } })).toBe('LETTER, 2x3');
    expect(describeSavedSettings(customised())).toBe('Dark Slide preset, LETTER, 2x3, landscape, custom tuning, custom margins');
  });

  it('extractSavedSettings never includes banner crop or header title', () => {
    const json = JSON.stringify(extractSavedSettings(customised()));
    expect(json).not.toMatch(/bannerCrop|headerTitle/);
  });
});

describe('reducer', () => {
  it('HYDRATE_SETTINGS replaces the three setting groups and nothing else', () => {
    const c = customised();
    const next = workflowReducer(initialState, { type: 'HYDRATE_SETTINGS', ...c });
    expect(next.masterParams).toBe(c.masterParams);
    expect(next.layoutConfig).toBe(c.layoutConfig);
    expect(next.uploadedItems).toBe(initialState.uploadedItems);
    expect(next.currentPhase).toBe(1);
  });

  it('RESET_WORKFLOW keeps the user choices but clears per-document state', () => {
    const c = customised();
    let state = workflowReducer(initialState, { type: 'HYDRATE_SETTINGS', ...c });
    state = workflowReducer(state, { type: 'SET_EXCLUDED_PAGES', pages: new Set([2]) });
    const reset = workflowReducer(state, { type: 'RESET_WORKFLOW' });
    expect(reset.masterParams).toBe(c.masterParams);
    expect(reset.processingToggles.sharpen).toBe(true);
    expect(reset.layoutConfig.paperSize).toBe('LETTER');
    expect(reset.layoutConfig.gridFormat).toBe('2x3');
    expect(reset.layoutConfig.headerTitle).toBe(''); // per-document: cleared
    expect(reset.excludedPages.size).toBe(0);
  });
});

describe('storage key contract', () => {
  it('only ever writes under the documented key (privacy policy names it)', () => {
    const s = new MemStorage();
    const spy = vi.spyOn(s, 'setItem');
    writeSavedSettings(customised(), s);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe('npo.settings.v1');
  });
});
