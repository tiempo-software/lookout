import { config } from '../config.js';

export interface PathStatus {
  name: string;
  ready: boolean;
  readyTime?: string | null;
  tracks: string[];
  bytesReceived: number;
  bytesSent: number;
  readers: number;
  source?: string | null;
}

/** MediaMTX 1.23 reports both the new names (available/tracks2/readerCount/inboundBytes) and the deprecated ones. */
interface RawPathItem {
  name: string;
  available?: boolean;
  availableTime?: string | null;
  tracks2?: { codec: string }[];
  readerCount?: number;
  inboundBytes?: number;
  outboundBytes?: number;
  // deprecated spellings, still sent by 1.x
  ready?: boolean;
  readyTime?: string | null;
  tracks?: string[];
  bytesReceived?: number;
  bytesSent?: number;
  readers?: { type: string; id: string }[];
  source?: { type: string; id: string } | null;
}

async function getJson<T>(url: string, timeoutMs = 3000): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Live status of every MediaMTX path (camera). Throws if MediaMTX is not reachable. */
export async function listPaths(): Promise<PathStatus[]> {
  const data = await getJson<{ items: RawPathItem[] }>(`${config.mediamtxApi}/v3/paths/list?itemsPerPage=100`);
  return (data.items ?? []).map((p) => ({
    name: p.name,
    ready: p.available ?? p.ready ?? false,
    readyTime: p.availableTime ?? p.readyTime ?? null,
    tracks: p.tracks2?.map((t) => t.codec) ?? p.tracks ?? [],
    bytesReceived: p.inboundBytes ?? p.bytesReceived ?? 0,
    bytesSent: p.outboundBytes ?? p.bytesSent ?? 0,
    readers: p.readerCount ?? p.readers?.length ?? 0,
    source: p.source?.type ?? null,
  }));
}

export async function mediamtxReachable(): Promise<boolean> {
  try {
    await listPaths();
    return true;
  } catch {
    return false;
  }
}

export interface RecordingSegment {
  start: string; // RFC3339
  duration: number; // seconds
}

/** Recorded segments for a path, via the MediaMTX playback server. */
export async function listRecordings(pathName: string): Promise<RecordingSegment[]> {
  const url = `${config.mediamtxPlayback}/list?path=${encodeURIComponent(pathName)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`playback list -> HTTP ${res.status}`);
  const items = (await res.json()) as { start: string; duration: number }[];
  return items.map((i) => ({ start: i.start, duration: i.duration }));
}

export function recordingUrl(pathName: string, start: string, duration: number): string {
  const q = new URLSearchParams({ path: pathName, start, duration: String(duration), format: 'mp4' });
  return `${config.mediamtxPlayback}/get?${q.toString()}`;
}
