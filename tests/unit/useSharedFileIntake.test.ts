/**
 * Page side of the share target: the hook that runs when Dark Print is opened with ?shared=N.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const takeSharedFiles = vi.fn<[], Promise<File[]>>();
vi.mock('../../lib/services/SharedFileService', async (orig) => ({
  ...(await orig<typeof import('../../lib/services/SharedFileService')>()),
  takeSharedFiles: () => takeSharedFiles(),
}));

import { useSharedFileIntake } from '../../lib/workflow/hooks/useSharedFileIntake';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ProbeProps = { onFiles: (f: File[]) => void; onProblem: (m: string) => void };
function Probe({ onFiles, onProblem }: ProbeProps) {
  useSharedFileIntake(onFiles, onProblem);
  return null;
}

let root: Root;
let host: HTMLElement;
const pdf = () => new File([new Uint8Array([37, 80, 68, 70])], 'n.pdf', { type: 'application/pdf' });

async function mount(url: string, strict = false) {
  window.history.replaceState({ keep: 1 }, '', url);
  const onFiles = vi.fn();
  const onProblem = vi.fn();
  const tree = createElement(Probe, { onFiles, onProblem });
  await act(async () => { root.render(strict ? createElement(StrictMode, null, tree) : tree); });
  await act(async () => { await Promise.resolve(); });
  return { onFiles, onProblem };
}

beforeEach(() => {
  takeSharedFiles.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('useSharedFileIntake', () => {
  it('does nothing on a normal page load', async () => {
    const { onFiles, onProblem } = await mount('/tools/dark-print/');
    expect(takeSharedFiles).not.toHaveBeenCalled();
    expect(onFiles).not.toHaveBeenCalled();
    expect(onProblem).not.toHaveBeenCalled();
  });

  it('hands shared PDFs to the upload flow and strips only the flag from the URL', async () => {
    takeSharedFiles.mockResolvedValue([pdf()]);
    const { onFiles, onProblem } = await mount('/tools/dark-print/?shared=1&utm=x#top');
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0][0][0].name).toBe('n.pdf');
    expect(onProblem).not.toHaveBeenCalled();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/tools/dark-print/?utm=x#top');
    expect(window.history.state).toEqual({ keep: 1 }); // router state untouched
  });

  it('runs once even under React StrictMode double-invoked effects', async () => {
    takeSharedFiles.mockResolvedValue([pdf()]);
    const { onFiles } = await mount('/tools/dark-print/?shared=1', true);
    expect(takeSharedFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledTimes(1);
  });

  it('?shared=none explains that only PDFs work, without touching the cache', async () => {
    const { onFiles, onProblem } = await mount('/tools/dark-print/?shared=none');
    expect(takeSharedFiles).not.toHaveBeenCalled();
    expect(onFiles).not.toHaveBeenCalled();
    expect(onProblem.mock.calls[0][0]).toMatch(/only pdf/i);
    expect(window.location.search).toBe('');
  });

  it('reports a problem when the share cache is empty or unreadable', async () => {
    takeSharedFiles.mockResolvedValue([]);
    let r = await mount('/tools/dark-print/?shared=1');
    expect(r.onProblem).toHaveBeenCalledTimes(1);
    expect(r.onFiles).not.toHaveBeenCalled();

    await act(async () => root.unmount());
    root = createRoot(host);
    takeSharedFiles.mockRejectedValue(new Error('boom'));
    r = await mount('/tools/dark-print/?shared=err');
    expect(r.onProblem).toHaveBeenCalledTimes(1);
  });

  it('ignores junk values of the flag', async () => {
    const { onFiles, onProblem } = await mount('/tools/dark-print/?shared=<script>');
    expect(takeSharedFiles).not.toHaveBeenCalled();
    expect(onFiles).not.toHaveBeenCalled();
    expect(onProblem).not.toHaveBeenCalled();
  });
});
