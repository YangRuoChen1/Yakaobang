import type { CanvasNode, FlashcardRecord, InkPoint, InkStroke } from "../types/schema";

const DB_NAME = "omniread_studio_v1";
const DB_VERSION = 1;
const STORE_STROKES = "ink_strokes";
const STORE_CANVAS = "canvas_nodes";
const STORE_CARDS = "flashcards";
const STORE_AUDIO = "audio_blobs";

function openStudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_STROKES)) db.createObjectStore(STORE_STROKES, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE_CANVAS)) db.createObjectStore(STORE_CANVAS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE_CARDS)) db.createObjectStore(STORE_CARDS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE_AUDIO)) db.createObjectStore(STORE_AUDIO);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveInkStroke(stroke: InkStroke): Promise<void> {
  const db = await openStudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_STROKES, "readwrite");
    tx.objectStore(STORE_STROKES).put(stroke);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadInkStrokes(docId: string): Promise<InkStroke[]> {
  const db = await openStudioDb();
  const res = await new Promise<InkStroke[]>((resolve, reject) => {
    const tx = db.transaction(STORE_STROKES, "readonly");
    const req = tx.objectStore(STORE_STROKES).getAll();
    req.onsuccess = () => {
      const rows = (req.result as InkStroke[]).filter((s) => s.docId === docId && !s.deletedAt);
      resolve(rows.sort((a, b) => a.createdAt - b.createdAt));
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return res;
}

export async function saveCanvasNode(node: CanvasNode): Promise<void> {
  const db = await openStudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CANVAS, "readwrite");
    tx.objectStore(STORE_CANVAS).put(node);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadCanvasNodes(docId: string): Promise<CanvasNode[]> {
  const db = await openStudioDb();
  const res = await new Promise<CanvasNode[]>((resolve, reject) => {
    const tx = db.transaction(STORE_CANVAS, "readonly");
    const req = tx.objectStore(STORE_CANVAS).getAll();
    req.onsuccess = () => resolve((req.result as CanvasNode[]).filter((n) => n.docId === docId && !n.deletedAt));
    req.onerror = () => reject(req.error);
  });
  db.close();
  return res;
}

export async function saveFlashcard(card: FlashcardRecord): Promise<void> {
  const db = await openStudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CARDS, "readwrite");
    tx.objectStore(STORE_CARDS).put(card);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadFlashcards(docId?: string): Promise<FlashcardRecord[]> {
  const db = await openStudioDb();
  const res = await new Promise<FlashcardRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_CARDS, "readonly");
    const req = tx.objectStore(STORE_CARDS).getAll();
    req.onsuccess = () => {
      const rows = (req.result as FlashcardRecord[]).filter((c) => !c.deletedAt && (!docId || c.docId === docId));
      resolve(rows.sort((a, b) => a.fsrs.due - b.fsrs.due));
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return res;
}

export async function saveAudioBlob(docId: string, blob: Blob): Promise<void> {
  const db = await openStudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO, "readwrite");
    tx.objectStore(STORE_AUDIO).put(blob, docId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadAudioBlob(docId: string): Promise<Blob | null> {
  const db = await openStudioDb();
  const res = await new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO, "readonly");
    const req = tx.objectStore(STORE_AUDIO).get(docId);
    req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return res;
}

export async function deleteAudioBlob(docId: string): Promise<void> {
  const db = await openStudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO, "readwrite");
    tx.objectStore(STORE_AUDIO).delete(docId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

/**
 * Ramer-Douglas-Peucker simplification for lightweight normalized ink storage.
 */
export function simplifyInkPoints(points: InkPoint[], epsilon = 0.0012): InkPoint[] {
  if (points.length <= 2) return points;
  const distToLine = (p: InkPoint, a: InkPoint, b: InkPoint): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (dx === 0 && dy === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };
  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i++) {
    const d = distToLine(points[i], points[0], points[end]);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = simplifyInkPoints(points.slice(0, index + 1), epsilon);
    const right = simplifyInkPoints(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [points[0], points[end]];
}
