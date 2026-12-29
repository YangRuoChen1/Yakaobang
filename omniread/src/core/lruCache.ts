export interface LruBitmapEntry {
  key: string;
  canvas: HTMLCanvasElement;
  bytes: number;
}

/**
 * Strict byte-budgeted LRU cache for offscreen rendered PDF page canvases.
 * Actively releases GPU/RAM memory by zeroing evicted canvas dimensions.
 */
export class PageBitmapLRU {
  private map = new Map<string, LruBitmapEntry>();
  private currentBytes = 0;
  readonly maxBytes: number;

  constructor(maxBytes?: number) {
    if (typeof maxBytes === "number" && maxBytes > 0) {
      this.maxBytes = maxBytes;
    } else {
      const devMem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
      if (typeof devMem === "number" && devMem <= 4) this.maxBytes = 96 * 1024 * 1024;
      else if (typeof devMem === "number" && devMem <= 8) this.maxBytes = 150 * 1024 * 1024;
      else this.maxBytes = 256 * 1024 * 1024;
    }
  }

  get usedBytes(): number {
    return this.currentBytes;
  }

  get size(): number {
    return this.map.size;
  }

  get(key: string): HTMLCanvasElement | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.canvas;
  }

  set(key: string, canvas: HTMLCanvasElement): void {
    const existing = this.map.get(key);
    if (existing) {
      this.currentBytes -= existing.bytes;
      this.map.delete(key);
    }
    const bytes = Math.max(1, canvas.width * canvas.height * 4);
    this.map.set(key, { key, canvas, bytes });
    this.currentBytes += bytes;
    this.evictIfNeeded();
  }

  evictOutside(keepPrefix: string, minPage: number, maxPage: number): void {
    for (const [k, entry] of Array.from(this.map.entries())) {
      if (!k.startsWith(keepPrefix)) continue;
      const pagePart = Number(k.slice(keepPrefix.length).split("@")[0]);
      if (Number.isFinite(pagePart) && (pagePart < minPage || pagePart > maxPage)) {
        this.disposeEntry(k, entry);
      }
    }
  }

  private evictIfNeeded(): void {
    while (this.currentBytes > this.maxBytes && this.map.size > 1) {
      const oldestKey = this.map.keys().next().value;
      if (!oldestKey) break;
      const entry = this.map.get(oldestKey);
      if (entry) this.disposeEntry(oldestKey, entry);
    }
  }

  private disposeEntry(key: string, entry: LruBitmapEntry): void {
    entry.canvas.width = 0;
    entry.canvas.height = 0;
    this.currentBytes = Math.max(0, this.currentBytes - entry.bytes);
    this.map.delete(key);
  }

  clear(): void {
    for (const [k, entry] of Array.from(this.map.entries())) {
      this.disposeEntry(k, entry);
    }
  }
}
