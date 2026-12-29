import { BlockRecord, DocumentRecord, SidecarExport } from "../types/schema";

const DB_NAME = "omniread_wal_v1";
const DB_VERSION = 1;
const STORE_DOCS = "documents";
const STORE_BLOCKS = "blocks";
const STORE_BLOBS = "blobs";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DOCS)) db.createObjectStore(STORE_DOCS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE_BLOCKS)) db.createObjectStore(STORE_BLOCKS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE_BLOBS)) db.createObjectStore(STORE_BLOBS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function requestStoragePersistence(): Promise<boolean> {
  try {
    if (navigator.storage && typeof navigator.storage.persist === "function") {
      const already = await navigator.storage.persisted();
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported environments
  }
  return false;
}

export async function saveDocumentRecord(doc: DocumentRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, "readwrite");
    tx.objectStore(STORE_DOCS).put(doc);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadAllDocuments(): Promise<DocumentRecord[]> {
  const db = await openDb();
  const res = await new Promise<DocumentRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, "readonly");
    const req = tx.objectStore(STORE_DOCS).getAll();
    req.onsuccess = () => resolve((req.result as DocumentRecord[]).filter((d) => !d.deletedAt));
    req.onerror = () => reject(req.error);
  });
  db.close();
  return res.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveBlockRecord(block: BlockRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOCKS, "readwrite");
    tx.objectStore(STORE_BLOCKS).put(block);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadBlocksForDoc(docId: string): Promise<BlockRecord[]> {
  const db = await openDb();
  const res = await new Promise<BlockRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOCKS, "readonly");
    const req = tx.objectStore(STORE_BLOCKS).getAll();
    req.onsuccess = () => {
      const rows = (req.result as BlockRecord[]).filter((b) => b.docId === docId && !b.deletedAt);
      resolve(rows.sort((a, b) => a.physicalPage - b.physicalPage || a.orderKey.localeCompare(b.orderKey)));
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return res;
}

export async function saveLocalBlob(docId: string, bytes: Uint8Array): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, "readwrite");
    tx.objectStore(STORE_BLOBS).put(bytes, docId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function deleteLocalBlob(docId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, "readwrite");
    tx.objectStore(STORE_BLOBS).delete(docId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function deleteDocumentFromLibrary(docId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_DOCS, STORE_BLOBS], "readwrite");
    const docsStore = tx.objectStore(STORE_DOCS);
    const getReq = docsStore.get(docId);
    getReq.onsuccess = () => {
      const rec = getReq.result as DocumentRecord | undefined;
      if (rec) {
        docsStore.put({ ...rec, deletedAt: Date.now(), updatedAt: Date.now() });
      }
    };
    tx.objectStore(STORE_BLOBS).delete(docId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadLocalBlob(docId: string): Promise<Uint8Array | null> {
  const db = await openDb();
  const res = await new Promise<Uint8Array | null>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, "readonly");
    const req = tx.objectStore(STORE_BLOBS).get(docId);
    req.onsuccess = () => resolve(req.result instanceof Uint8Array ? req.result : null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return res;
}

export function buildSidecarMarkdown(doc: DocumentRecord, blocks: BlockRecord[]): string {
  const lines: string[] = [
    `# ${doc.fileName}`,
    ``,
    `- **Fingerprint (SHA-256)**: \`${doc.fingerprint.slice(0, 16)}\``,
    `- **Pages**: ${doc.physicalPageCount}`,
    `- **Exported**: ${new Date().toISOString()}`,
    ``
  ];
  for (const b of blocks) {
    lines.push(`## p.${b.physicalPage} (Book: ${b.logicalPageLabel}) · ${b.kind}`);
    if (b.text) lines.push(`> ${b.text.replace(/\n/g, "\n> ")}`);
    if (b.note) lines.push(`\n${b.note}`);
    lines.push(``);
  }
  return lines.join("\n");
}

export function downloadTextFile(filename: string, content: string, mime = "text/plain;charset=utf-8"): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSidecarJson(doc: DocumentRecord, blocks: BlockRecord[]): void {
  const payload: SidecarExport = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    document: doc,
    blocks
  };
  downloadTextFile(`${doc.fileName}.omniread.json`, JSON.stringify(payload, null, 2), "application/json");
}
