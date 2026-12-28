/**
 * Recorded-segment delivery.
 *
 * MediaMTX's playback server builds each MP4 on the fly and streams it without byte-range support.
 * Safari (iOS in particular) refuses to play a <video src> unless the server answers Range requests
 * with 206, and seeking needs them everywhere. So a segment is first copied from MediaMTX into
 * data/cache/, then served from disk with full Range support. Cached files are removed after an hour.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { config } from './config.js';
import { logger } from './logger.js';
import { recordingUrl } from './mediamtx/api.js';

const log = logger.child({ component: 'recordings' });

export const SEGMENT_CACHE_DIR = path.join(config.dataDir, 'cache');
const CACHE_TTL_MS = 60 * 60 * 1000;
/** Time allowed for MediaMTX to answer with headers (it has to find and open the segment). */
const HEADERS_TIMEOUT_MS = 30_000;
/** Time allowed for the whole segment to be copied (a 2 Mbit/s 15-minute segment is ~225 MB). */
const BODY_TIMEOUT_MS = 10 * 60_000;

const inflight = new Map<string, Promise<string>>();

export class SegmentError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** File name for a cached segment; start is validated upstream but every non-alphanumeric is replaced anyway. */
export function segmentCacheName(cameraId: string, start: string, duration: number): string {
  return `${cameraId}_${start.replace(/[^0-9A-Za-z]/g, '_')}_${Math.ceil(duration)}.mp4`;
}

export type ByteRange = { start: number; end: number };

/**
 * Parse an HTTP Range header for a resource of `size` bytes.
 * Returns undefined when there is no (usable) header, 'unsatisfiable' for a range past the end,
 * otherwise the inclusive byte range. Only the first range of a multi-range request is honoured.
 */
export function parseRange(header: string | undefined, size: number): ByteRange | 'unsatisfiable' | undefined {
  if (!header) return undefined;
  const m = /^bytes=(\d*)-(\d*)(?:,|$)/.exec(header.trim());
  if (!m) return undefined;
  const [, a, b] = m;
  if (a === '' && b === '') return undefined;
  if (a === '') {
    // suffix range: last N bytes
    const n = Number(b);
    if (n <= 0) return 'unsatisfiable';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  if (start >= size) return 'unsatisfiable';
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (end < start) return 'unsatisfiable';
  return { start, end };
}

/** Delete cached segments (and abandoned partial downloads) older than the TTL. */
export function pruneSegmentCache(now = Date.now()): void {
  if (!fs.existsSync(SEGMENT_CACHE_DIR)) return;
  for (const name of fs.readdirSync(SEGMENT_CACHE_DIR)) {
    const file = path.join(SEGMENT_CACHE_DIR, name);
    try {
      if (now - fs.statSync(file).mtimeMs > CACHE_TTL_MS) fs.unlinkSync(file);
    } catch {
      /* raced with another request */
    }
  }
}

/** Return the path of a local copy of the segment, fetching it from MediaMTX if needed. */
export async function fetchSegment(cameraId: string, start: string, duration: number): Promise<string> {
  const file = path.join(SEGMENT_CACHE_DIR, segmentCacheName(cameraId, start, duration));
  if (fs.existsSync(file)) {
    const now = new Date();
    fs.utimesSync(file, now, now); // keep recently played segments cached
    return file;
  }
  const pending = inflight.get(file);
  if (pending) return pending;

  const job = (async () => {
    fs.mkdirSync(SEGMENT_CACHE_DIR, { recursive: true });
    const ctl = new AbortController();
    let timer = setTimeout(() => ctl.abort(), HEADERS_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(recordingUrl(cameraId, start, duration), { signal: ctl.signal });
    } catch (err) {
      clearTimeout(timer);
      throw new SegmentError(502, `playback server unreachable: ${(err as Error).message}`);
    }
    clearTimeout(timer);
    if (!res.ok || !res.body) throw new SegmentError(res.status === 404 ? 404 : 502, 'segment not available');

    const tmp = `${file}.part`;
    timer = setTimeout(() => ctl.abort(), BODY_TIMEOUT_MS);
    try {
      await pipeline(Readable.fromWeb(res.body as WebReadableStream), fs.createWriteStream(tmp, { mode: 0o600 }));
      fs.renameSync(tmp, file);
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      throw new SegmentError(502, `segment download failed: ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    log.debug({ camera: cameraId, start, duration, bytes: fs.statSync(file).size }, 'segment cached');
    return file;
  })().finally(() => inflight.delete(file));

  inflight.set(file, job);
  return job;
}
