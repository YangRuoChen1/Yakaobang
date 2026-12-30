const CHUNK_SIZE = 65536; // 64 KB

/**
 * Fast 3-chunk SHA-256 content fingerprint (fileSize + head 64KB + mid 64KB + tail 64KB).
 * Anchors documents across renames/moves without loading hundreds of MB into RAM.
 */
export async function computeFileFingerprint(data: Blob | Uint8Array): Promise<string> {
  const size = data instanceof Blob ? data.size : data.byteLength;
  const readSlice = async (start: number, end: number): Promise<Uint8Array> => {
    const safeStart = Math.max(0, Math.min(size, start));
    const safeEnd = Math.max(safeStart, Math.min(size, end));
    if (data instanceof Blob) {
      const buf = await data.slice(safeStart, safeEnd).arrayBuffer();
      return new Uint8Array(buf);
    }
    return data.subarray(safeStart, safeEnd);
  };

  const head = await readSlice(0, CHUNK_SIZE);
  const midStart = Math.max(0, Math.floor((size - CHUNK_SIZE) / 2));
  const mid = size > CHUNK_SIZE ? await readSlice(midStart, midStart + CHUNK_SIZE) : new Uint8Array(0);
  const tail = size > CHUNK_SIZE * 2 ? await readSlice(size - CHUNK_SIZE, size) : new Uint8Array(0);

  const sizeBytes = new TextEncoder().encode(String(size) + "|");
  const combined = new Uint8Array(sizeBytes.byteLength + head.byteLength + mid.byteLength + tail.byteLength);
  let offset = 0;
  for (const part of [sizeBytes, head, mid, tail]) {
    combined.set(part, offset);
    offset += part.byteLength;
  }

  if (globalThis.crypto && globalThis.crypto.subtle && typeof globalThis.crypto.subtle.digest === "function") {
    try {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", combined);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      // Fallback below for restricted WebViews
    }
  }
  // Safe deterministic FNV-1a fallback when crypto.subtle is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < combined.length; i++) {
    h1 ^= combined[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= combined[combined.length - 1 - i];
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, "0") +
    (h2 >>> 0).toString(16).padStart(8, "0") +
    (size >>> 0).toString(16).padStart(8, "0")
  );
}
