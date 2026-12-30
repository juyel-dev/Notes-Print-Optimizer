// @vitest-environment node
/**
 * Drift guard: the manifest's share_target and public/sw.js are two halves of one contract. If either side
 * changes alone, Android keeps offering "Print Optimizer" in the share sheet but the share silently fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import manifest from '../../app/manifest';

const sw = fs.readFileSync(path.resolve(__dirname, '../../public/sw.js'), 'utf8');
const base = process.env.NEXT_PUBLIC_BASE_PATH || '';

describe('manifest share_target <-> sw.js contract', () => {
  const target = manifest().share_target;

  it('declares a multipart POST for PDF files under the field name the SW reads', () => {
    expect(target).toBeDefined();
    expect(target!.method).toBe('POST');
    expect(target!.enctype).toBe('multipart/form-data');
    const files = target!.params.files as unknown as Array<{ name: string; accept: string[] }>;
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('files');
    expect(files[0].accept).toContain('application/pdf');
    expect(sw).toMatch(/\.getAll\('files'\)/); // SW reads the same field name
  });

  it('action is the exact path the SW intercepts', () => {
    expect(target!.action).toBe(`${base}/share-target/`);
    expect(sw).toContain('const SHARE_ACTION = `${BASE}/share-target/`;');
  });

  it('the share lands on a precached tool route that exists', () => {
    expect(sw).toContain('const SHARE_DEST = `${BASE}/tools/dark-print/`;');
    expect(sw).toMatch(/TOOL_ROUTES = \[[^\]]*'\/tools\/dark-print\/'/);
  });

  it('stays inside the app scope (browsers ignore a share_target outside scope)', () => {
    const scope = manifest().scope!;
    expect(target!.action.startsWith(scope)).toBe(true);
  });
});
