import type { TimestampMs } from "../types/schema";

export const OMNIREAD_CLIENT_VERSION = "0.4.0";

export interface SyncDeltaItem {
  deltaId: string;
  deviceId: string;
  entityType: "document" | "block" | "stroke" | "canvas" | "flashcard" | "workspace";
  entityId: string;
  op: "upsert" | "delete";
  fieldClock: Record<string, TimestampMs>;
  payload: Record<string, unknown>;
  createdAt: TimestampMs;
  synced: boolean;
}

export interface ConflictRecord {
  entityId: string;
  field: string;
  localVal: unknown;
  localTs: TimestampMs;
  remoteVal: unknown;
  remoteTs: TimestampMs;
}

const QUEUE_KEY = "or_sync_delta_queue_v1";
const DEVICE_KEY = "or_device_id_v1";

export function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = `dev_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export function loadDeltaQueue(): SyncDeltaItem[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveDeltaQueue(queue: SyncDeltaItem[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-300)));
  } catch {
    // Ignore quota errors
  }
}

export function enqueueDelta(
  entityType: SyncDeltaItem["entityType"],
  entityId: string,
  op: "upsert" | "delete",
  payload: Record<string, unknown>
): SyncDeltaItem {
  const now = Date.now();
  const fieldClock: Record<string, TimestampMs> = {};
  for (const key of Object.keys(payload)) {
    fieldClock[key] = now;
  }
  const item: SyncDeltaItem = {
    deltaId: `dlt_${now}_${Math.random().toString(36).slice(2, 7)}`,
    deviceId: getDeviceId(),
    entityType,
    entityId,
    op,
    fieldClock,
    payload,
    createdAt: now,
    synced: false
  };
  const q = loadDeltaQueue();
  q.push(item);
  saveDeltaQueue(q);
  return item;
}

export function markAllDeltasSynced(): SyncDeltaItem[] {
  const q = loadDeltaQueue().map((d) => ({ ...d, synced: true }));
  saveDeltaQueue(q);
  return q;
}

/**
 * Field-level Last-Write-Wins merge with conflict reporting when two devices edit
 * the same field within a close concurrent window (< 10s).
 */
export function mergeFieldLevel(
  entityId: string,
  localObj: Record<string, unknown>,
  localClock: Record<string, TimestampMs>,
  remoteObj: Record<string, unknown>,
  remoteClock: Record<string, TimestampMs>
): { merged: Record<string, unknown>; clock: Record<string, TimestampMs>; conflicts: ConflictRecord[] } {
  const merged: Record<string, unknown> = { ...localObj };
  const clock: Record<string, TimestampMs> = { ...localClock };
  const conflicts: ConflictRecord[] = [];
  const keys = new Set([...Object.keys(localObj), ...Object.keys(remoteObj)]);

  for (const k of keys) {
    const lTs = localClock[k] ?? 0;
    const rTs = remoteClock[k] ?? 0;
    const lVal = localObj[k];
    const rVal = remoteObj[k];
    if (JSON.stringify(lVal) === JSON.stringify(rVal)) {
      clock[k] = Math.max(lTs, rTs);
      continue;
    }
    if (lTs > 0 && rTs > 0 && Math.abs(lTs - rTs) <= 10000) {
      conflicts.push({ entityId, field: k, localVal: lVal, localTs: lTs, remoteVal: rVal, remoteTs: rTs });
    }
    if (rTs >= lTs) {
      merged[k] = rVal;
      clock[k] = rTs;
    }
  }
  return { merged, clock, conflicts };
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map((x) => Number(x) || 0);
  const pb = b.split(".").map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

export function isClientCompatible(minCompatibleClientVersion: string): boolean {
  return compareSemver(OMNIREAD_CLIENT_VERSION, minCompatibleClientVersion) >= 0;
}
