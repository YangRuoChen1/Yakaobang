import React, { useMemo, useRef, useState } from "react";
import {
  DictEntry,
  loadCustomDict,
  lookupOfflineDict,
  parseCustomDictText,
  saveCustomDict
} from "../core/offlineDict";
import {
  OMNIREAD_CLIENT_VERSION,
  SyncDeltaItem,
  isClientCompatible,
  markAllDeltasSynced
} from "../core/syncEngine";
import { QuickCaptureItem, SavedWorkspace } from "../core/workspaceStore";
import { CitationMeta, formatBibTeX, formatRIS, lookupCitationByIdentifier } from "../core/citation";
import { loadSupabaseCfg, saveSupabaseCfg, SupabaseSyncConfig } from "../core/supabaseSync";

interface ToolsDrawerProps {
  splitMode: boolean;
  syncOffset: number;
  collapseMode: boolean;
  workspaces: SavedWorkspace[];
  inbox: QuickCaptureItem[];
  deltas: SyncDeltaItem[];
  onToggleSplit: () => void;
  onChangeSyncOffset: (delta: number) => void;
  onToggleCollapse: () => void;
  onSaveWorkspace: (name: string) => void;
  onRestoreWorkspace: (ws: SavedWorkspace) => void;
  onAddInbox: (text: string) => void;
  onConvertInboxToNote: (item: QuickCaptureItem) => void;
  onAddDictFlashcard: (entry: DictEntry) => void;
  onDeltasUpdated: (next: SyncDeltaItem[]) => void;
  onBatchHighlight: (keyword: string) => void;
  onSupabaseSync: (cfg: SupabaseSyncConfig) => void;
  onPrintClean: () => void;
  onClose: () => void;
  onFlash: (msg: string) => void;
}

export const ToolsDrawer: React.FC<ToolsDrawerProps> = ({
  splitMode,
  syncOffset,
  collapseMode,
  workspaces,
  inbox,
  deltas,
  onToggleSplit,
  onChangeSyncOffset,
  onToggleCollapse,
  onSaveWorkspace,
  onRestoreWorkspace,
  onAddInbox,
  onConvertInboxToNote,
  onAddDictFlashcard,
  onDeltasUpdated,
  onBatchHighlight,
  onSupabaseSync,
  onPrintClean,
  onClose,
  onFlash
}) => {
  const [tab, setTab] = useState<"dict" | "ws" | "inbox" | "cite" | "sync">("dict");
  const [dictQuery, setDictQuery] = useState("");
  const [wsName, setWsName] = useState("");
  const [inboxDraft, setInboxDraft] = useState("");
  const [batchKw, setBatchKw] = useState("");
  const [citeInput, setCiteInput] = useState("");
  const [citeResult, setCiteResult] = useState<CitationMeta | null>(null);
  const [citeBusy, setCiteBusy] = useState(false);
  const [sbCfg, setSbCfg] = useState<SupabaseSyncConfig>(() => loadSupabaseCfg());
  const dictFileRef = useRef<HTMLInputElement | null>(null);

  const dictResults = useMemo(() => lookupOfflineDict(dictQuery), [dictQuery]);
  const pendingCount = useMemo(() => deltas.filter((d) => !d.synced).length, [deltas]);
  const compatible = useMemo(() => isClientCompatible("0.1.0"), []);

  return (
    <div
      style={{
        position: "fixed",
        right: 12,
        top: 52,
        width: "min(92vw, 340px)",
        maxHeight: "calc(100dvh - 70px)",
        background: "var(--surface-panel)",
        border: "1px solid var(--border-subtle)",
        borderRadius: 14,
        boxShadow: "var(--shadow-float)",
        zIndex: 65,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden"
      }}
    >
      <div
        style={{
          padding: "8px 10px",
          borderBottom: "1px solid var(--border-subtle)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: 12,
          fontWeight: 700
        }}
      >
        <span>🧰 高级协同工具</span>
        <button className="or-btn" style={{ height: 24, padding: "0 6px" }} onClick={onClose}>✕</button>
      </div>

      {/* Quick toggles bar */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4, padding: 8, borderBottom: "1px solid var(--border-subtle)" }}>
        <button className={`or-btn ${splitMode ? "or-btn-primary" : ""}`} onClick={onToggleSplit}>
          ◫ 双屏对照
        </button>
        <button className={`or-btn ${collapseMode ? "or-btn-primary" : ""}`} onClick={onToggleCollapse}>
          ⇳ 挤压折叠
        </button>
        <button className="or-btn" onClick={onPrintClean}>
          🖨 打印重排
        </button>
      </div>

      {splitMode && (
        <div style={{ padding: "6px 10px", background: "var(--accent-soft)", borderBottom: "1px solid var(--border-subtle)", fontSize: 11, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span>双屏页码差锁定 (右页 − 左页)</span>
          <input
            type="number"
            value={syncOffset}
            onChange={(e) => onChangeSyncOffset(Number(e.target.value) || 0)}
            className="tabular-nums"
            style={{ width: 46, textAlign: "center", borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)" }}
          />
        </div>
      )}

      {/* Keyword batch highlight (PDF-XChange style) */}
      <div style={{ display: "flex", gap: 4, padding: "6px 8px", borderBottom: "1px solid var(--border-subtle)" }}>
        <input
          value={batchKw}
          onChange={(e) => setBatchKw(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && batchKw.trim()) {
              onBatchHighlight(batchKw.trim());
              setBatchKw("");
            }
          }}
          placeholder="全文档关键词批量高亮（回车执行）..."
          style={{ flex: 1, height: 26, borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", padding: "0 8px", fontSize: 11 }}
        />
        <button className="or-btn or-btn-primary" style={{ height: 26, fontSize: 10 }} onClick={() => { if (!batchKw.trim()) return; onBatchHighlight(batchKw.trim()); setBatchKw(""); }}>
          批量高亮
        </button>
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", gap: 3, padding: 6, borderBottom: "1px solid var(--border-subtle)" }}>
        {([
          ["dict", "词典"],
          ["ws", "工作区"],
          ["inbox", `捕获(${inbox.length})`],
          ["cite", "引用"],
          ["sync", `同步(${pendingCount})`]
        ] as const).map(([k, lbl]) => (
          <button key={k} className={`or-btn ${tab === k ? "or-btn-primary" : ""}`} style={{ flex: 1, padding: "0 3px", fontSize: 10 }} onClick={() => setTab(k)}>
            {lbl}
          </button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
        {tab === "dict" && (
          <>
            <input ref={dictFileRef} type="file" accept=".json,.tsv,.csv,.txt" style={{ display: "none" }} onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const parsed = parseCustomDictText(await f.text());
                const merged = [...parsed, ...loadCustomDict()];
                saveCustomDict(merged);
                onFlash(`已挂载离线词典：新增 ${parsed.length} 条词条`);
              } catch {
                onFlash("词典解析失败，请使用 JSON 或 TSV 格式");
              }
              e.target.value = "";
            }} />
            <div style={{ display: "flex", gap: 4 }}>
              <input value={dictQuery} onChange={(e) => setDictQuery(e.target.value)} placeholder="0ms 离线查词（如 hyperkalemia / 休克）..." style={{ flex: 1, height: 30, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", padding: "0 8px", fontSize: 11 }} />
              <button className="or-btn" onClick={() => dictFileRef.current?.click()}>挂载</button>
            </div>
            {dictResults.map((entry, idx) => (
              <div key={`${entry.term}_${idx}`} style={{ padding: 8, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", display: "flex", flexDirection: "column", gap: 3 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: 12 }}>{entry.term} · {entry.zh}</strong>
                  <button className="or-btn" style={{ height: 22, padding: "0 6px", fontSize: 10 }} onClick={() => onAddDictFlashcard(entry)}>+闪卡</button>
                </div>
                {entry.note && <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>{entry.note}</div>}
              </div>
            ))}
          </>
        )}

        {tab === "ws" && (
          <>
            <div style={{ display: "flex", gap: 4 }}>
              <input value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder="工作区名称（如：期末心电图冲刺）" style={{ flex: 1, height: 30, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", padding: "0 8px", fontSize: 11 }} />
              <button className="or-btn or-btn-primary" onClick={() => {
                const nm = wsName.trim();
                if (!nm) return;
                onSaveWorkspace(nm);
                setWsName("");
              }}>保存</button>
            </div>
            {workspaces.length === 0 ? (
              <div style={{ fontSize: 11, color: "var(--text-secondary)", textAlign: "center", padding: 16 }}>暂无保存的工作区会话</div>
            ) : (
              workspaces.map((ws) => (
                <button key={ws.id} onClick={() => onRestoreWorkspace(ws)} style={{ textAlign: "left", padding: 8, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", cursor: "pointer" }}>
                  <div style={{ fontSize: 12, fontWeight: 700 }}>{ws.name}</div>
                  <div className="tabular-nums" style={{ fontSize: 10, color: "var(--text-secondary)" }}>
                    {ws.docName} · p.{ws.physicalPage} · {Math.round(ws.zoom * 100)}% {ws.splitMode ? "· 双屏" : ""}
                  </div>
                </button>
              ))
            )}
          </>
        )}

        {tab === "inbox" && (
          <>
            <div style={{ display: "flex", gap: 4 }}>
              <input value={inboxDraft} onChange={(e) => setInboxDraft(e.target.value)} onKeyDown={(e) => {
                if (e.key === "Enter" && inboxDraft.trim()) {
                  onAddInbox(inboxDraft.trim());
                  setInboxDraft("");
                }
              }} placeholder="随手捕获摘录/灵感，回车入箱..." style={{ flex: 1, height: 30, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", padding: "0 8px", fontSize: 11 }} />
              <button className="or-btn or-btn-primary" onClick={() => {
                if (!inboxDraft.trim()) return;
                onAddInbox(inboxDraft.trim());
                setInboxDraft("");
              }}>入箱</button>
            </div>
            {inbox.length === 0 ? (
              <div style={{ fontSize: 11, color: "var(--text-secondary)", textAlign: "center", padding: 16 }}>捕获箱为空</div>
            ) : (
              inbox.map((it) => (
                <div key={it.id} style={{ padding: 8, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ fontSize: 12 }}>{it.text}</div>
                  <button className="or-btn" style={{ alignSelf: "flex-end", height: 22, fontSize: 10 }} onClick={() => onConvertInboxToNote(it)}>
                    转入当前页笔记 ↗
                  </button>
                </div>
              ))
            )}
          </>
        )}

        {tab === "cite" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", gap: 4 }}>
              <input value={citeInput} onChange={(e) => setCiteInput(e.target.value)} placeholder="输入 DOI 或 PMID（如 34567890）..." style={{ flex: 1, height: 30, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", padding: "0 8px", fontSize: 11 }} />
              <button disabled={citeBusy} className="or-btn or-btn-primary" onClick={async () => {
                if (!citeInput.trim()) return;
                setCiteBusy(true);
                try {
                  const res = await lookupCitationByIdentifier(citeInput.trim());
                  setCiteResult(res);
                  onFlash("已自动补全文献元数据");
                } catch (err) {
                  onFlash(`查询失败：${err instanceof Error ? err.message : "网络异常"}`);
                } finally {
                  setCiteBusy(false);
                }
              }}>{citeBusy ? "查中" : "查询"}</button>
            </div>
            {citeResult && (
              <div style={{ padding: 8, borderRadius: 8, background: "var(--surface-elevated)", border: "1px solid var(--border-subtle)", fontSize: 11, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontWeight: 700 }}>{citeResult.title}</div>
                <div style={{ color: "var(--text-secondary)", fontSize: 10 }}>{citeResult.authors.slice(0, 4).join(", ")} · {citeResult.journal} ({citeResult.year})</div>
                <div style={{ display: "flex", gap: 4 }}>
                  <button className="or-btn" onClick={() => { navigator.clipboard?.writeText(formatBibTeX(citeResult)); onFlash("已复制 BibTeX"); }}>复制 BibTeX</button>
                  <button className="or-btn" onClick={() => { navigator.clipboard?.writeText(formatRIS(citeResult)); onFlash("已复制 RIS"); }}>复制 RIS</button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "sync" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 11 }}>
            <div style={{ padding: 8, borderRadius: 8, background: "var(--surface-elevated)", border: "1px solid var(--border-subtle)", lineHeight: 1.6 }}>
              <div>客户端版本：<strong className="tabular-nums">v{OMNIREAD_CLIENT_VERSION}</strong></div>
              <div>兼容闸门：<strong style={{ color: compatible ? "var(--success)" : "var(--danger)" }}>{compatible ? "✅ 可读写" : "🔒 只读降级（请升级）"}</strong></div>
              <div>待上传 Delta：<strong className="tabular-nums">{pendingCount}</strong> / {deltas.length} 条</div>
            </div>
            <div style={{ padding: 8, borderRadius: 8, background: "var(--surface-elevated)", border: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: 5 }}>
              <div style={{ fontWeight: 700, fontSize: 11 }}>☁️ Supabase 账号云同步（复用鸭考帮）</div>
              <input value={sbCfg.email} onChange={(e) => setSbCfg({ ...sbCfg, email: e.target.value })} placeholder="登录邮箱（如 abc@gmail.com）" style={{ height: 26, borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--surface-panel)", color: "var(--text-primary)", padding: "0 6px", fontSize: 11 }} />
              <input value={sbCfg.anonKey} onChange={(e) => setSbCfg({ ...sbCfg, anonKey: e.target.value })} placeholder="Supabase Anon Key" style={{ height: 26, borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--surface-panel)", color: "var(--text-primary)", padding: "0 6px", fontSize: 11 }} />
              <button className="or-btn or-btn-primary" onClick={() => { saveSupabaseCfg(sbCfg); onSupabaseSync(sbCfg); }}>
                立即云端双向同步
              </button>
            </div>
            <button
              className="or-btn or-btn-primary"
              disabled={pendingCount === 0}
              onClick={() => {
                const updated = markAllDeltasSynced();
                onDeltasUpdated(updated);
                onFlash(`已完成 ${pendingCount} 条 Delta 增量推送`);
              }}
            >
              立即 Flush 增量同步队列
            </button>
            <button
              className="or-btn"
              onClick={() => {
                const payload = {
                  schemaVersion: 1,
                  clientVersion: OMNIREAD_CLIENT_VERSION,
                  exportedAt: new Date().toISOString(),
                  workspaces,
                  inbox,
                  deltas
                };
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `omniread-escape-hatch-${Date.now()}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                onFlash("已导出全库开放 JSON 逃生舱备份");
              }}
            >
              🛟 全库无损导出 (JSON 逃生舱)
            </button>
            <div style={{ fontSize: 10, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              元数据轨（Block/墨迹/画布/闪卡）走字段级时间戳 Delta 增量队列，重型 PDF/录音走本地占位与按需加载。
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
