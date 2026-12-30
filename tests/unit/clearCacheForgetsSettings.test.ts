import { describe, it, expect, beforeEach } from 'vitest';
import { clearAppCaches } from '../../lib/menu/actions';
import { SETTINGS_STORAGE_KEY } from '../../lib/workflow/savedSettings';

describe('Menu -> Clear Cache', () => {
  beforeEach(() => localStorage.clear());

  it('also forgets the remembered print settings, but leaves the theme preference alone', async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ v: 1, layout: { paperSize: 'LEGAL' } }));
    localStorage.setItem('po:theme', 'dark');
    const result = await clearAppCaches();
    expect(result.ok).toBe(true);
    expect(localStorage.getItem(SETTINGS_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem('po:theme')).toBe('dark');
  });
});
