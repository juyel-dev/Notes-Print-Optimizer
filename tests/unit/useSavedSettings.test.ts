/**
 * The persistence hook wired to the REAL workflow reducer (useWorkflow), in jsdom with real localStorage.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useWorkflow } from '../../lib/workflow/useWorkflow';
import { useSavedSettings } from '../../lib/workflow/hooks/useSavedSettings';
import { SETTINGS_STORAGE_KEY } from '../../lib/workflow/savedSettings';
import { ParameterGenerator } from '../../lib/optimizer/parameterGenerator';
import type { UploadedPdfItem } from '../../lib/workflow/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Api = { wf: ReturnType<typeof useWorkflow>; saved: ReturnType<typeof useSavedSettings> };
let api: Api;
function Harness() {
  const wf = useWorkflow();
  const saved = useSavedSettings(wf.state, wf.actions);
  api = { wf, saved };
  return null;
}

let root: Root;
let host: HTMLElement;
const stored = () => localStorage.getItem(SETTINGS_STORAGE_KEY);
const flush = (ms = 500) => act(async () => { vi.advanceTimersByTime(ms); });

async function mount(strict = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(strict ? createElement(StrictMode, null, createElement(Harness)) : createElement(Harness)); });
}

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); localStorage.clear(); });

const savedChoice = {
  v: 1,
  params: { preset: 'PW_DARK_SLIDE', sharpenAmount: 40 },
  toggles: { sharpen: true },
  layout: { paperSize: 'LETTER', gridFormat: '2x3' },
};

describe('useSavedSettings', () => {
  it('first visit: nothing stored, nothing written, no notice', async () => {
    await mount();
    await flush();
    expect(stored()).toBeNull();
    expect(api.saved.notice).toBeNull();
    expect(api.wf.state.masterParams.preset).toBe('AUTO_ADAPTIVE');
  });

  it('restores saved settings on mount and says what it applied', async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(savedChoice));
    await mount();
    const { state } = api.wf;
    expect(state.masterParams.preset).toBe('PW_DARK_SLIDE');
    expect(state.masterParams.sharpenAmount).toBe(40);
    expect(state.processingToggles.sharpen).toBe(true);
    expect(state.layoutConfig.paperSize).toBe('LETTER');
    expect(state.layoutConfig.gridFormat).toBe('2x3');
    expect(api.saved.notice).toBe('Dark Slide preset, LETTER, 2x3, custom tuning');
  });

  it('restores only once under React StrictMode', async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(savedChoice));
    await mount(true);
    expect(api.wf.state.layoutConfig.gridFormat).toBe('2x3');
    expect(api.saved.notice).toContain('Dark Slide');
  });

  it('a corrupted entry is ignored: defaults, no notice, no crash', async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, '{oops');
    await mount();
    expect(api.wf.state.masterParams.preset).toBe('AUTO_ADAPTIVE');
    expect(api.saved.notice).toBeNull();
  });

  it('saves a change after the debounce (not before), and flushes on pagehide', async () => {
    await mount();
    await act(async () => { api.wf.actions.updateLayoutConfig({ paperSize: 'LEGAL' }); });
    await flush(100);
    expect(stored()).toBeNull(); // still debouncing
    await flush(400);
    expect(JSON.parse(stored()!).layout.paperSize).toBe('LEGAL');

    await act(async () => { api.wf.actions.updateLayoutConfig({ gridFormat: '3x3' }); });
    await act(async () => { window.dispatchEvent(new Event('pagehide')); }); // tab being killed
    expect(JSON.parse(stored()!).layout.gridFormat).toBe('3x3');
  });

  it('changing back to the defaults removes the stored entry', async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(savedChoice));
    await mount();
    await act(async () => {
      api.wf.actions.setMasterParams(ParameterGenerator.getPresetParameters('AUTO_ADAPTIVE'));
      api.wf.actions.setProcessingToggles({ ...api.wf.state.processingToggles, sharpen: false });
      api.wf.actions.updateLayoutConfig({ paperSize: 'A4', gridFormat: '2x2' });
    });
    await flush();
    expect(stored()).toBeNull();
  });

  it('"Reset to defaults" forgets the saved settings and returns the app to defaults', async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(savedChoice));
    await mount();
    expect(api.saved.notice).not.toBeNull();
    await act(async () => { api.saved.resetToDefaults(); });
    expect(stored()).toBeNull(); // forgotten immediately, not only after the save debounce (user may close the tab right away)
    await flush();
    expect(stored()).toBeNull();
    expect(api.saved.notice).toBeNull();
    expect(api.wf.state.masterParams.preset).toBe('AUTO_ADAPTIVE');
    expect(api.wf.state.layoutConfig.gridFormat).toBe('2x2');
    expect(api.wf.state.processingToggles.sharpen).toBe(false);
  });

  it('never restores under a document that is already open (workflow not pristine)', async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(savedChoice));
    const hydrate = vi.fn();
    function Probe() {
      const wf = useWorkflow();
      useSavedSettings({ ...wf.state, uploadedItems: [{ id: 'x' } as unknown as UploadedPdfItem] }, { hydrateSettings: hydrate });
      return null;
    }
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    await act(async () => { root.render(createElement(Probe)); });
    expect(hydrate).not.toHaveBeenCalled();
  });

  it('blocked storage (getItem throws) does not break the app', async () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    await mount();
    expect(api.wf.state.masterParams.preset).toBe('AUTO_ADAPTIVE');
    spy.mockRestore();
  });
});

describe('useSavedSettings: clearing is not undone by closing the tab', () => {
  it('pagehide does not re-write settings that were already saved, then cleared (e.g. Menu -> Clear Cache)', async () => {
    await mount();
    await act(async () => { api.wf.actions.updateLayoutConfig({ paperSize: 'LEGAL' }); });
    await flush(); // written
    expect(stored()).not.toBeNull();
    localStorage.removeItem(SETTINGS_STORAGE_KEY); // what Clear Cache does
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(stored()).toBeNull();
  });
});
