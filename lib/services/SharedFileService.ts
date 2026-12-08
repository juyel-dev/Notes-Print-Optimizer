/**
 * SharedFileService — page side of the Web Share Target.
 *
 * public/sw.js answers the share POST, parks the shared PDF(s) in the `npo-share` cache and redirects to
 * /tools/dark-print/?shared=N. This service takes them back out (once: entries are deleted as they are
 * read) so the app can feed them into the normal upload flow.
 *
 * Privacy: shares are user files. Entries are one-shot and also expire (SHARE_TTL_MS), so a share that
 * was never picked up does not linger in browser storage.
 */

/** Keep in sync with public/sw.js. */
export const SHARE_CACHE = 'npo-share';
export const SHARE_TTL_MS = 30 * 60 * 1000;

export type SharedFlag = 'none' | 'err' | `${number}`;

/** The `?shared=` value the SW redirected with, or null when this page load is not a share. */
export function readSharedFlag(search: string): SharedFlag | null {
  const value = new URLSearchParams(search).get('shared');
  if (value === 'none' || value === 'err') return value;
  return value && /^\d{1,2}$/.test(value) ? (value as SharedFlag) : null;
}

/**
 * Returns the shared files (oldest first) and removes them from the cache.
 * `storage` is injectable for tests; defaults to the browser's CacheStorage.
 */
export async function takeSharedFiles(
  storage: Pick<CacheStorage, 'open'> | undefined = typeof caches === 'undefined' ? undefined : caches,
  now: number = Date.now(),
): Promise<File[]> {
  if (!storage) return [];
  const cache = await storage.open(SHARE_CACHE);
  const requests = [...(await cache.keys())].sort((a, b) => (a.url < b.url ? -1 : 1));
  const files: File[] = [];
  for (const request of requests) {
    const response = await cache.match(request);
    await cache.delete(request); // one-shot, even if reading fails below
    if (!response) continue;
    const sharedAt = Number(response.headers.get('x-shared-at'));
    if (!Number.isFinite(sharedAt) || now - sharedAt > SHARE_TTL_MS) continue; // expired: dropped, not delivered
    const blob = await response.blob();
    if (blob.size === 0) continue;
    const rawName = response.headers.get('x-file-name');
    let name = 'shared.pdf';
    try {
      if (rawName) name = decodeURIComponent(rawName);
    } catch {
      /* malformed header: keep default */
    }
    files.push(new File([blob], name, { type: 'application/pdf' }));
  }
  return files;
}
