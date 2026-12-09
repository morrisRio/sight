import { fullImageUrl, lightboxFullImageUrl, thumbnailUrl } from "./client";

function createAbortError(): Error {
    const err = new Error("Aborted");
    err.name = "AbortError";
    return err;
}

export function isAbortError(err: unknown): boolean {
    return (
        err instanceof Error &&
        (err.name === "AbortError" || (err as { code?: string }).code === "ABORT_ERR")
    );
}

interface CacheEntry {
    url: string;
    refCount: number;
}

class ObjectUrlCache {
    private map = new Map<string, CacheEntry>();

    constructor(private readonly maxEntries: number) {}

    has(key: string): boolean {
        return this.map.has(key);
    }

    acquire(key: string): string | null {
        const entry = this.map.get(key);
        if (!entry) return null;
        // Refresh LRU order
        this.map.delete(key);
        entry.refCount += 1;
        this.map.set(key, entry);
        return entry.url;
    }

    put(key: string, url: string, initialRefs = 0): string {
        const existing = this.map.get(key);
        if (existing) {
            URL.revokeObjectURL(url);
            this.map.delete(key);
            existing.refCount += initialRefs;
            this.map.set(key, existing);
            return existing.url;
        }
        this.map.set(key, { url, refCount: initialRefs });
        this.evictIfNeeded(key);
        return url;
    }

    release(key: string): void {
        const entry = this.map.get(key);
        if (!entry) return;
        entry.refCount = Math.max(0, entry.refCount - 1);
        this.evictIfNeeded();
    }

    private evictIfNeeded(protectKey?: string): void {
        if (this.map.size <= this.maxEntries) return;
        for (const [k, entry] of this.map.entries()) {
            if (this.map.size <= this.maxEntries) break;
            if (k === protectKey) continue;
            if (entry.refCount === 0) {
                URL.revokeObjectURL(entry.url);
                this.map.delete(k);
            }
        }
    }
}

interface QueuedTask<T> {
    signal?: AbortSignal;
    fn: () => Promise<T>;
    resolve: (v: T) => void;
    reject: (e: unknown) => void;
    onAbort?: () => void;
}

class ClientQueue {
    private active = 0;
    private pending: QueuedTask<any>[] = [];

    constructor(private readonly concurrency: number) {}

    run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
        if (signal?.aborted) {
            return Promise.reject(createAbortError());
        }

        return new Promise<T>((resolve, reject) => {
            const task: QueuedTask<T> = { signal, fn, resolve, reject };
            if (this.active < this.concurrency) {
                this.start(task);
                return;
            }

            if (signal) {
                const onAbort = () => {
                    const idx = this.pending.indexOf(task);
                    if (idx !== -1) {
                        this.pending.splice(idx, 1);
                        reject(createAbortError());
                    }
                };
                task.onAbort = onAbort;
                signal.addEventListener("abort", onAbort, { once: true });
            }

            this.pending.push(task);
        });
    }

    clearPending(): void {
        const queued = this.pending.splice(0, this.pending.length);
        for (const task of queued) {
            if (task.signal && task.onAbort) {
                task.signal.removeEventListener("abort", task.onAbort);
            }
            task.reject(createAbortError());
        }
    }

    private start<T>(task: QueuedTask<T>): void {
        if (task.signal && task.onAbort) {
            task.signal.removeEventListener("abort", task.onAbort);
            task.onAbort = undefined;
        }
        if (task.signal?.aborted) {
            task.reject(createAbortError());
            this.drain();
            return;
        }
        this.active++;
        Promise.resolve()
            .then(() => task.fn())
            .then(
                (val) => task.resolve(val),
                (err) => task.reject(err),
            )
            .finally(() => {
                this.active--;
                this.drain();
            });
    }

    private drain(): void {
        while (this.active < this.concurrency && this.pending.length > 0) {
            const next = this.pending.shift()!;
            this.start(next);
        }
    }
}

interface Waiter {
    resolve: (url: string) => void;
    reject: (err: unknown) => void;
    cleanup: () => void;
}

interface SharedFetch {
    controller: AbortController;
    waiters: Set<Waiter>;
}

const thumbCache = new ObjectUrlCache(400);
const previewCache = new ObjectUrlCache(30);

// Cap concurrent browser image fetches well below the HTTP/1.1 6-connection limit
// so folder navigation, ratings, metadata, and active full previews are never starved.
const thumbQueue = new ClientQueue(2);
const preloadQueue = new ClientQueue(1);

const inFlightThumbs = new Map<string, SharedFetch>();
const inFlightPreviews = new Map<string, SharedFetch>();

let masterController = new AbortController();

function combineSignals(
    signals: Array<AbortSignal | undefined>,
    timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
    const ac = new AbortController();
    const listeners: Array<{ sig: AbortSignal; fn: () => void }> = [];

    const abort = () => {
        if (!ac.signal.aborted) {
            ac.abort();
        }
    };

    for (const sig of signals) {
        if (!sig) continue;
        if (sig.aborted) {
            ac.abort();
            break;
        }
        sig.addEventListener("abort", abort, { once: true });
        listeners.push({ sig, fn: abort });
    }

    const timer = window.setTimeout(abort, timeoutMs);

    return {
        signal: ac.signal,
        cleanup: () => {
            window.clearTimeout(timer);
            for (const { sig, fn } of listeners) {
                sig.removeEventListener("abort", fn);
            }
        },
    };
}

async function fetchBlobUrl(url: string, signal: AbortSignal, timeoutMs: number): Promise<string> {
    const combined = combineSignals([signal, masterController.signal], timeoutMs);
    try {
        const res = await fetch(url, { signal: combined.signal });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        const blob = await res.blob();
        if (combined.signal.aborted) {
            throw createAbortError();
        }
        return URL.createObjectURL(blob);
    } finally {
        combined.cleanup();
    }
}

function attachSharedFetch(
    inFlightMap: Map<string, SharedFetch>,
    cache: ObjectUrlCache,
    key: string,
    startWork: (signal: AbortSignal) => Promise<string>,
    callerSignal?: AbortSignal,
    holdRef = true,
): Promise<string> {
    if (callerSignal?.aborted) {
        return Promise.reject(createAbortError());
    }

    let shared = inFlightMap.get(key);
    if (!shared) {
        const controller = new AbortController();
        const waiters = new Set<Waiter>();
        shared = { controller, waiters };
        inFlightMap.set(key, shared);

        const current = shared;
        startWork(controller.signal).then(
            (objectUrl) => {
                inFlightMap.delete(key);
                const cachedUrl = cache.put(key, objectUrl, 0);
                for (const w of current.waiters) {
                    w.cleanup();
                    w.resolve(cachedUrl);
                }
                current.waiters.clear();
            },
            (err) => {
                inFlightMap.delete(key);
                for (const w of current.waiters) {
                    w.cleanup();
                    w.reject(err);
                }
                current.waiters.clear();
            },
        );
    }

    const activeShared = shared;
    return new Promise<string>((resolve, reject) => {
        const waiter: Waiter = {
            resolve: (url) => {
                if (holdRef) {
                    const acquired = cache.acquire(key);
                    resolve(acquired || url);
                } else {
                    resolve(url);
                }
            },
            reject,
            cleanup: () => {},
        };

        if (callerSignal) {
            const onAbort = () => {
                if (!activeShared.waiters.delete(waiter)) return;
                waiter.cleanup();
                reject(createAbortError());
                if (activeShared.waiters.size === 0 && !activeShared.controller.signal.aborted) {
                    activeShared.controller.abort();
                }
            };
            callerSignal.addEventListener("abort", onAbort, { once: true });
            waiter.cleanup = () => callerSignal.removeEventListener("abort", onAbort);
        }

        activeShared.waiters.add(waiter);
    });
}

export function hasCachedThumbnail(filePath: string): boolean {
    return thumbCache.has(filePath);
}

export function acquireThumbnail(filePath: string, signal?: AbortSignal): Promise<string> {
    const cached = thumbCache.acquire(filePath);
    if (cached) return Promise.resolve(cached);

    return attachSharedFetch(
        inFlightThumbs,
        thumbCache,
        filePath,
        (taskSignal) =>
            thumbQueue.run(
                () => fetchBlobUrl(thumbnailUrl(filePath), taskSignal, 30_000),
                taskSignal,
            ),
        signal,
        true,
    );
}

export function releaseThumbnail(filePath: string): void {
    thumbCache.release(filePath);
}

export function acquireFullPreview(filePath: string, signal?: AbortSignal): Promise<string> {
    const cached = previewCache.acquire(filePath);
    if (cached) return Promise.resolve(cached);

    // High priority: bypass preloadQueue so the currently viewed image loads immediately.
    return attachSharedFetch(
        inFlightPreviews,
        previewCache,
        filePath,
        (taskSignal) => fetchBlobUrl(fullImageUrl(filePath), taskSignal, 45_000),
        signal,
        true,
    );
}

export function releaseFullPreview(filePath: string): void {
    previewCache.release(filePath);
}

export function preloadFullPreview(filePath: string, signal?: AbortSignal): Promise<void> {
    if (previewCache.has(filePath)) return Promise.resolve();

    return attachSharedFetch(
        inFlightPreviews,
        previewCache,
        filePath,
        (taskSignal) =>
            preloadQueue.run(
                () => fetchBlobUrl(fullImageUrl(filePath), taskSignal, 45_000),
                taskSignal,
            ),
        signal,
        false,
    ).then(() => undefined);
}

export function fetchLightboxImageUrl(
    filePath: string,
    signal?: AbortSignal,
): Promise<string> {
    const combined = combineSignals([signal, masterController.signal], 60_000);
    return fetch(lightboxFullImageUrl(filePath), { signal: combined.signal })
        .then(async (res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const blob = await res.blob();
            if (combined.signal.aborted) {
                throw createAbortError();
            }
            return URL.createObjectURL(blob);
        })
        .finally(() => {
            combined.cleanup();
        });
}

/**
 * Immediately aborts all in-flight and queued thumbnail, preview, preload, and lightbox fetches.
 * Call before folder navigation so HTTP/1.1 connections are immediately available.
 */
export function cancelAllImageLoads(): void {
    thumbQueue.clearPending();
    preloadQueue.clearPending();
    masterController.abort();
    masterController = new AbortController();
}
