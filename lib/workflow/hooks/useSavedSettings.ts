'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkflowState } from '../types';
import type { WorkflowActions } from '../useWorkflow';
import {
  applySavedSettings,
  clearSavedSettings,
  defaultSettingsSource,
  describeSavedSettings,
  readSavedSettings,
  writeSavedSettings,
  type SettingsSource,
} from '../savedSettings';

type SettingsState = Pick<
  WorkflowState,
  'masterParams' | 'processingToggles' | 'layoutConfig' | 'currentPhase' | 'uploadedItems' | 'isProcessing'
>;

const SAVE_DEBOUNCE_MS = 400;

/**
 * Remembers the user's processing + layout choices across visits (localStorage, this device only).
 *  - Restores once on mount, and only while the workflow is still pristine (nothing uploaded yet), so it
 *    can never change settings under a document that is already being worked on.
 *  - Saves after changes (debounced, and flushed when the page is hidden so a killed mobile tab keeps them).
 *  - Equal-to-defaults removes the stored entry, so "Reset" really forgets.
 * Returns a short description of what was restored (to tell the user), plus dismiss/reset actions.
 */
export function useSavedSettings(
  state: SettingsState,
  actions: Pick<WorkflowActions, 'hydrateSettings'>,
): { notice: string | null; dismissNotice: () => void; resetToDefaults: () => void } {
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const started = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const saved = readSavedSettings();
    const current = stateRef.current;
    const pristine = current.currentPhase === 1 && current.uploadedItems.length === 0 && !current.isProcessing;
    if (saved && pristine) {
      const next = applySavedSettings(saved, current);
      actionsRef.current.hydrateSettings(next);
      const summary = describeSavedSettings(next);
      if (summary) setNotice(summary);
    }
    setReady(true);
  }, []);

  const { masterParams, processingToggles, layoutConfig } = state;
  useEffect(() => {
    if (!ready) return;
    const snapshot: SettingsSource = { masterParams, processingToggles, layoutConfig };
    let pending = true;
    const timer = setTimeout(() => {
      pending = false;
      writeSavedSettings(snapshot);
    }, SAVE_DEBOUNCE_MS);
    // Only a change that has not been written yet is flushed. Otherwise closing the tab would silently
    // re-create settings the user just cleared (Menu -> Clear Cache / Reset to defaults).
    const flush = () => {
      if (!pending) return;
      pending = false;
      clearTimeout(timer);
      writeSavedSettings(snapshot);
    };
    window.addEventListener('pagehide', flush);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
    };
  }, [ready, masterParams, processingToggles, layoutConfig]);

  const dismissNotice = useCallback(() => setNotice(null), []);
  const resetToDefaults = useCallback(() => {
    clearSavedSettings();
    actionsRef.current.hydrateSettings(defaultSettingsSource());
    setNotice(null);
  }, []);

  return { notice, dismissNotice, resetToDefaults };
}
