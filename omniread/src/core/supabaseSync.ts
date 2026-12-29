import type { BlockRecord, FlashcardRecord, InkStroke } from "../types/schema";

const DEFAULT_SUPABASE_URL = "https://kcmiyysstrpyeqqskxbh.supabase.co";
const TABLE_NAME = "yakaobang_saves";

export interface OmniReadCloudPayload {
  schemaVersion: 1;
  updatedAt: number;
  blocks: BlockRecord[];
  strokes: InkStroke[];
  flashcards: FlashcardRecord[];
}

export interface SupabaseSyncConfig {
  baseUrl: string;
  anonKey: string;
  token: string;
  email: string;
}

const CFG_KEY = "or_supabase_cfg_v1";

export function loadSupabaseCfg(): SupabaseSyncConfig {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === "object") {
        return {
          baseUrl: String(p.baseUrl || DEFAULT_SUPABASE_URL),
          anonKey: String(p.anonKey || ""),
          token: String(p.token || ""),
          email: String(p.email || "")
        };
      }
    }
  } catch {
    // Fallback
  }
  return {
    baseUrl: DEFAULT_SUPABASE_URL,
    anonKey: "",
    token: "",
    email: ""
  };
}

export function saveSupabaseCfg(cfg: SupabaseSyncConfig): void {
  try {
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore quota
  }
}

export function mergeByIdTimestamp<T extends { id: string; updatedAt: number; deletedAt?: number }>(
  localArr: T[],
  cloudArr: T[]
): T[] {
  const map = new Map<string, T>();
  for (const it of [...cloudArr, ...localArr]) {
    if (!it || !it.id) continue;
    const old = map.get(it.id);
    if (!old) {
      map.set(it.id, it);
      continue;
    }
    const itTs = Math.max(it.updatedAt || 0, it.deletedAt || 0);
    const oldTs = Math.max(old.updatedAt || 0, old.deletedAt || 0);
    if (itTs > oldTs || (itTs === oldTs && !!it.deletedAt && !old.deletedAt)) {
      map.set(it.id, it);
    }
  }
  return Array.from(map.values());
}

export async function syncWithYakaobangSupabase(
  cfg: SupabaseSyncConfig,
  localPayload: OmniReadCloudPayload
): Promise<OmniReadCloudPayload> {
  if (!cfg.baseUrl || !cfg.anonKey || !cfg.email) {
    throw new Error("请先填写 Supabase Anon Key 与账号邮箱");
  }
  const normEmail = cfg.email.trim().toLowerCase();
  const key = `ykb_u_${normEmail}_omniread`;
  const headers: Record<string, string> = {
    apikey: cfg.anonKey,
    Authorization: `Bearer ${cfg.token || cfg.anonKey}`,
    "Content-Type": "application/json"
  };

  // Pull
  const pullRes = await fetch(
    `${cfg.baseUrl.replace(/\/$/, "")}/rest/v1/${TABLE_NAME}?username=eq.${encodeURIComponent(key)}&select=data`,
    { headers }
  );
  let remote: Partial<OmniReadCloudPayload> = {};
  if (pullRes.ok) {
    const rows = await pullRes.json();
    if (rows?.[0]?.data && typeof rows[0].data === "object") {
      remote = rows[0].data as Partial<OmniReadCloudPayload>;
    }
  }

  // Merge by id + updatedAt / deletedAt tombstones
  const merged: OmniReadCloudPayload = {
    schemaVersion: 1,
    updatedAt: Date.now(),
    blocks: mergeByIdTimestamp(localPayload.blocks, Array.isArray(remote.blocks) ? remote.blocks : []),
    strokes: mergeByIdTimestamp(localPayload.strokes, Array.isArray(remote.strokes) ? remote.strokes : []),
    flashcards: mergeByIdTimestamp(localPayload.flashcards, Array.isArray(remote.flashcards) ? remote.flashcards : [])
  };

  // Push merged back
  const pushRes = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/rest/v1/${TABLE_NAME}`, {
    method: "POST",
    headers: { ...headers, Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ username: key, data: merged })
  });
  if (!pushRes.ok) {
    throw new Error(`云端写入失败: HTTP ${pushRes.status}`);
  }
  return merged;
}
