// @vitest-environment node
/**
 * Web Share Target, end to end without a browser: the REAL public/sw.js runs in a vm sandbox with an
 * in-memory CacheStorage, receives a real multipart POST (Request + FormData), and the REAL
 * SharedFileService reads the result back. Not covered here (needs an installed Android PWA): Chrome
 * actually offering "Print Optimizer" in the share sheet.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  SHARE_CACHE,
  SHARE_TTL_MS,
  readSharedFlag,
  takeSharedFiles,
} from '../../lib/services/SharedFileService';

const SW_SOURCE = fs.readFileSync(path.resolve(__dirname, '../../public/sw.js'), 'utf8');
const ORIGIN = 'https://print.test';

/** Minimal in-memory CacheStorage: enough for open/put/match/keys/delete/add + caches.keys/delete/match. */
class FakeCache {
  entries = new Map<string, { bytes: Uint8Array<ArrayBuffer>; status: number; headers: [string, string][] }>();
  async put(req: Request | string, res: Response) {
    const url = typeof req === 'string' ? req : req.url;
    this.entries.set(url, {
      bytes: new Uint8Array(await res.arrayBuffer()),
      status: res.status,
      headers: [...res.headers.entries()],
    });
  }
  async add() { /* precache is irrelevant here */ }
  async match(req: Request | string) {
    const e = this.entries.get(typeof req === 'string' ? req : req.url);
    return e ? new Response(e.bytes, { status: e.status, headers: e.headers }) : undefined;
  }
  async keys() { return [...this.entries.keys()].map((u) => new Request(u)); }
  async delete(req: Request | string) { return this.entries.delete(typeof req === 'string' ? req : req.url); }
}
class FakeCacheStorage {
  stores = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name)!;
  }
  async keys() { return [...this.stores.keys()]; }
  async delete(name: string) { return this.stores.delete(name); }
  async match() { return undefined; }
}

type Listener = (event: Record<string, unknown>) => void;

function loadSw(swPath = '/sw.js') {
  const listeners: Record<string, Listener> = {};
  const caches = new FakeCacheStorage();
  const self = {
    location: new URL(`${ORIGIN}${swPath}`),
    addEventListener: (type: string, fn: Listener) => { listeners[type] = fn; },
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined },
  };
  const sandbox = {
    self, caches, console, URL, Request, Response, FormData, File, Blob, Promise, Date, encodeURIComponent,
    fetch: async () => new Response('network', { status: 200 }),
  };
  vm.runInNewContext(SW_SOURCE, sandbox);
  return { listeners, caches };
}

/** Dispatches a fetch event; resolves to the response the SW chose, or null when it did not respond. */
async function dispatchFetch(listeners: Record<string, Listener>, request: Request): Promise<Response | null> {
  let responded: Promise<Response> | null = null;
  listeners.fetch({ request, respondWith: (p: Promise<Response>) => { responded = p; } });
  return responded ? await responded : null;
}

const pdfBytes = (marker: string) => new TextEncoder().encode(`%PDF-1.7\n${marker}\n%%EOF`);

function sharePost(files: Array<[string, Uint8Array<ArrayBuffer>, string]>, path = '/share-target/') {
  const fd = new FormData();
  for (const [name, bytes, type] of files) fd.append('files', new File([bytes], name, { type }));
  return new Request(`${ORIGIN}${path}`, { method: 'POST', body: fd });
}

let sw: ReturnType<typeof loadSw>;
beforeEach(() => { sw = loadSw(); });

describe('public/sw.js share target', () => {
  it('stores a shared PDF, redirects 303 to Dark Print, and the page gets the identical bytes back once', async () => {
    const bytes = pdfBytes('lecture-1');
    const res = await dispatchFetch(sw.listeners, sharePost([['Physics notes (final).pdf', bytes, 'application/pdf']]));
    expect(res!.status).toBe(303);
    expect(res!.headers.get('location')).toBe(`${ORIGIN}/tools/dark-print/?shared=1`);

    const files = await takeSharedFiles(sw.caches as unknown as CacheStorage);
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('Physics notes (final).pdf'); // survives header encoding
    expect(files[0].type).toBe('application/pdf');
    expect(new Uint8Array(await files[0].arrayBuffer())).toEqual(bytes);

    expect(await takeSharedFiles(sw.caches as unknown as CacheStorage)).toEqual([]); // one-shot
  });

  it('keeps several PDFs, in order, and ignores non-PDF files in the same share', async () => {
    const res = await dispatchFetch(sw.listeners, sharePost([
      ['a.pdf', pdfBytes('a'), 'application/pdf'],
      ['photo.jpg', new Uint8Array([1, 2, 3]), 'image/jpeg'],
      ['b.PDF', pdfBytes('b'), ''], // no mime type: accepted by extension
    ]));
    expect(res!.headers.get('location')).toBe(`${ORIGIN}/tools/dark-print/?shared=2`);
    const files = await takeSharedFiles(sw.caches as unknown as CacheStorage);
    expect(files.map((f) => f.name)).toEqual(['a.pdf', 'b.PDF']);
  });

  it('rejects a share with no PDF: ?shared=none and nothing is stored', async () => {
    const res = await dispatchFetch(sw.listeners, sharePost([['x.png', new Uint8Array([9]), 'image/png']]));
    expect(res!.headers.get('location')).toBe(`${ORIGIN}/tools/dark-print/?shared=none`);
    expect(await takeSharedFiles(sw.caches as unknown as CacheStorage)).toEqual([]);
  });

  it('a newer share replaces an un-taken older one (user files do not pile up)', async () => {
    await dispatchFetch(sw.listeners, sharePost([['old.pdf', pdfBytes('old'), 'application/pdf']]));
    await dispatchFetch(sw.listeners, sharePost([['new.pdf', pdfBytes('new'), 'application/pdf']]));
    const files = await takeSharedFiles(sw.caches as unknown as CacheStorage);
    expect(files.map((f) => f.name)).toEqual(['new.pdf']);
  });

  it('a malformed body fails soft: ?shared=err instead of a broken page', async () => {
    const bad = new Request(`${ORIGIN}/share-target/`, { method: 'POST', body: 'not multipart', headers: { 'content-type': 'text/plain' } });
    const res = await dispatchFetch(sw.listeners, bad);
    expect(res!.status).toBe(303);
    expect(res!.headers.get('location')).toBe(`${ORIGIN}/tools/dark-print/?shared=err`);
  });

  it('GET on the share path bounces to the tool instead of a 404', async () => {
    const res = await dispatchFetch(sw.listeners, new Request(`${ORIGIN}/share-target/`));
    expect(res!.status).toBe(303);
    expect(res!.headers.get('location')).toBe(`${ORIGIN}/tools/dark-print/`);
  });

  it('does NOT touch any other POST (feedback endpoint, other paths, other origins)', async () => {
    const fd = () => { const f = new FormData(); f.append('files', new File([pdfBytes('z')], 'z.pdf', { type: 'application/pdf' })); return f; };
    for (const url of [`${ORIGIN}/other/`, `${ORIGIN}/share-target`, `${ORIGIN}/tools/dark-print/`, 'https://script.google.com/macros/s/abc/exec', 'https://evil.test/share-target/']) {
      const res = await dispatchFetch(sw.listeners, new Request(url, { method: 'POST', body: fd() }));
      expect(res, url).toBeNull();
    }
    expect(await takeSharedFiles(sw.caches as unknown as CacheStorage)).toEqual([]);
  });

  it('handles only POST and GET on the share path (PUT/DELETE/PATCH fall through)', async () => {
    for (const method of ['PUT', 'DELETE', 'PATCH']) {
      const res = await dispatchFetch(sw.listeners, new Request(`${ORIGIN}/share-target/`, { method, body: 'x' }));
      expect(res, method).toBeNull();
    }
  });

  it('works under a base path (project-page hosting)', async () => {
    const based = loadSw('/Notes-Print-Optimizer/sw.js');
    const res = await dispatchFetch(based.listeners, sharePost([['n.pdf', pdfBytes('n'), 'application/pdf']], '/Notes-Print-Optimizer/share-target/'));
    expect(res!.headers.get('location')).toBe(`${ORIGIN}/Notes-Print-Optimizer/tools/dark-print/?shared=1`);
    expect(await takeSharedFiles(based.caches as unknown as CacheStorage)).toHaveLength(1);
  });

  it('a service-worker update (activate) deletes old caches but keeps a pending share', async () => {
    await dispatchFetch(sw.listeners, sharePost([['keep.pdf', pdfBytes('keep'), 'application/pdf']]));
    await sw.caches.open('npo-v1-old');
    let done: Promise<unknown> = Promise.resolve();
    sw.listeners.activate({ waitUntil: (p: Promise<unknown>) => { done = p; } });
    await done;
    expect(await sw.caches.keys()).toContain(SHARE_CACHE);
    expect(await sw.caches.keys()).not.toContain('npo-v1-old');
    expect(await takeSharedFiles(sw.caches as unknown as CacheStorage)).toHaveLength(1);
  });
});

describe('SharedFileService', () => {
  it('drops expired shares instead of delivering stale user files', async () => {
    await dispatchFetch(sw.listeners, sharePost([['late.pdf', pdfBytes('late'), 'application/pdf']]));
    const files = await takeSharedFiles(sw.caches as unknown as CacheStorage, Date.now() + SHARE_TTL_MS + 60_000);
    expect(files).toEqual([]);
    expect(await takeSharedFiles(sw.caches as unknown as CacheStorage)).toEqual([]); // and it is gone
  });

  it('returns [] when CacheStorage is unavailable', async () => {
    expect(await takeSharedFiles(undefined)).toEqual([]);
  });

  it('readSharedFlag accepts only the flags the SW produces', () => {
    expect(readSharedFlag('?shared=1')).toBe('1');
    expect(readSharedFlag('?shared=10')).toBe('10');
    expect(readSharedFlag('?shared=none')).toBe('none');
    expect(readSharedFlag('?shared=err')).toBe('err');
    for (const bad of ['', '?shared=', '?shared=abc', '?shared=-1', '?shared=123', '?x=1', '?shared=1;rm']) {
      expect(readSharedFlag(bad), bad).toBeNull();
    }
  });
});
