import React, { useState } from "react";
import type { FlashcardRecord, FsrsRating } from "../types/schema";
import { formatIntervalLabel, scheduleFsrs } from "../core/fsrs";

interface FsrsViewProps {
  cards: FlashcardRecord[];
  onRateCard: (card: FlashcardRecord, rating: FsrsRating) => void;
  onJumpToCard: (card: FlashcardRecord) => void;
  onDeleteCard: (card: FlashcardRecord) => void;
}

export const FsrsView: React.FC<FsrsViewProps> = ({ cards, onRateCard, onJumpToCard, onDeleteCard }) => {
  const [showBack, setShowBack] = useState(false);
  const [revealedMasks, setRevealedMasks] = useState<Set<number>>(() => new Set());
  const [showAllList, setShowAllList] = useState(false);
  const now = Date.now();
  const dueCards = cards.filter((c) => c.fsrs.due <= now);
  const active = dueCards[0] ?? null;

  if (cards.length === 0) {
    return (
      <div style={{ padding: 24, textAlign: "center", fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.6 }}>
        还没有闪卡。在「大纲」面板里点击 <strong>「制卡 / 挖空 / 遮挡制卡」</strong>，或在离线词典点「+闪卡」。
      </div>
    );
  }

  if (!active) {
    return (
      <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ padding: 14, textAlign: "center", fontSize: 12, color: "var(--success)", fontWeight: 700, lineHeight: 1.7 }}>
          🎉 今日到期闪卡已全部复习完成！<br />
          <span style={{ color: "var(--text-secondary)", fontWeight: 400 }}>
            共 {cards.length} 张闪卡正在 FSRS 间隔调度中
          </span>
        </div>
        <button className="or-btn" onClick={() => setShowAllList((v) => !v)}>
          {showAllList ? "收起卡片管理" : `管理全部闪卡 (${cards.length})`}
        </button>
        {showAllList && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 340, overflowY: "auto" }}>
            {cards.map((c) => (
              <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px", borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", fontSize: 11 }}>
                <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.front}</span>
                <button className="or-btn" style={{ height: 22, padding: "0 6px", fontSize: 10 }} onClick={() => onJumpToCard(c)}>p.{c.physicalPage}</button>
                <button className="or-btn" style={{ height: 22, padding: "0 6px", fontSize: 10, color: "var(--danger)" }} onClick={() => { if (window.confirm("确定删除这张闪卡吗？")) onDeleteCard(c); }}>删除</button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const ratings: Array<{ r: FsrsRating; label: string; color: string }> = [
    { r: 1, label: "重来", color: "var(--danger)" },
    { r: 2, label: "困难", color: "#d97706" },
    { r: 3, label: "良好", color: "var(--accent-brand)" },
    { r: 4, label: "简单", color: "var(--success)" }
  ];

  const renderClozeFront = (raw: string) => {
    if (showBack) return raw.replace(/\{\{c\d+::(.*?)\}\}/g, "[$1]");
    return raw.replace(/\{\{c\d+::(.*?)\}\}/g, "[ ______ ]");
  };

  return (
    <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "var(--text-secondary)", gap: 6 }}>
        <span className="tabular-nums">待复习：{dueCards.length} / {cards.length}</span>
        <div style={{ display: "flex", gap: 4 }}>
          <button
            onClick={() => onJumpToCard(active)}
            style={{ border: "none", background: "var(--accent-soft)", color: "var(--accent-brand)", borderRadius: 6, padding: "2px 6px", fontWeight: 700, fontSize: 10, cursor: "pointer" }}
          >
            回源 p.{active.physicalPage} ↗
          </button>
          <button
            onClick={() => {
              if (window.confirm("确定删除当前闪卡吗？")) {
                setShowBack(false);
                setRevealedMasks(new Set());
                onDeleteCard(active);
              }
            }}
            style={{ border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--danger)", borderRadius: 6, padding: "2px 6px", fontWeight: 700, fontSize: 10, cursor: "pointer" }}
          >
            🗑 删除
          </button>
        </div>
      </div>

      <div
        style={{
          padding: 14,
          borderRadius: 12,
          border: "1px solid var(--border-subtle)",
          background: "var(--surface-elevated)",
          display: "flex",
          flexDirection: "column",
          gap: 10,
          minHeight: 130
        }}
      >
        <div style={{ fontSize: 10, color: "var(--text-secondary)", fontWeight: 700 }}>
          {active.type === "image_occlusion"
            ? "🩹 图片遮挡卡（点击蓝色块揭开）"
            : active.type === "cloze"
              ? "🕳 挖空卡 (Cloze)"
              : "💬 问答卡 (Q&A)"}
        </div>

        <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.6 }}>
          {active.type === "cloze" ? renderClozeFront(active.front) : active.front}
        </div>

        {active.type === "image_occlusion" && active.imageDataUrl && (
          <div style={{ position: "relative", alignSelf: "center", maxWidth: "100%" }}>
            <img
              src={active.imageDataUrl}
              alt="occlusion"
              style={{ display: "block", maxWidth: "100%", maxHeight: 220, borderRadius: 8, background: "#fff" }}
            />
            {(active.occlusionMasks ?? []).map((m, idx) => {
              const rev = showBack || revealedMasks.has(idx);
              return (
                <div
                  key={idx}
                  onClick={() =>
                    setRevealedMasks((prev) => {
                      const next = new Set(prev);
                      if (next.has(idx)) next.delete(idx);
                      else next.add(idx);
                      return next;
                    })
                  }
                  style={{
                    position: "absolute",
                    left: `${m.x * 100}%`,
                    top: `${m.y * 100}%`,
                    width: `${m.w * 100}%`,
                    height: `${m.h * 100}%`,
                    background: rev ? "transparent" : "#2563eb",
                    border: rev ? "2px dashed #16a34a" : "2px solid #fff",
                    borderRadius: 4,
                    cursor: "pointer"
                  }}
                />
              );
            })}
          </div>
        )}

        {showBack && active.type !== "image_occlusion" && (
          <div style={{ borderTop: "1px dashed var(--border-subtle)", paddingTop: 10, fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.6 }}>
            {active.back}
          </div>
        )}
      </div>

      {!showBack ? (
        <button className="or-btn or-btn-primary or-btn-touch" onClick={() => setShowBack(true)}>
          显示全部答案
        </button>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
          {ratings.map(({ r, label, color }) => {
            const next = scheduleFsrs(active.fsrs, r, now);
            return (
              <button
                key={r}
                onClick={() => {
                  setShowBack(false);
                  setRevealedMasks(new Set());
                  onRateCard(active, r);
                }}
                style={{
                  border: `1px solid ${color}`,
                  background: "var(--surface-elevated)",
                  color,
                  borderRadius: 8,
                  padding: "6px 4px",
                  cursor: "pointer",
                  fontSize: 11,
                  fontWeight: 700,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 2
                }}
              >
                <span>{label}</span>
                <span className="tabular-nums" style={{ fontSize: 9, opacity: 0.85 }}>
                  {formatIntervalLabel(next.scheduledDays)}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <button className="or-btn" style={{ fontSize: 11 }} onClick={() => setShowAllList((v) => !v)}>
        {showAllList ? "收起卡片列表" : `管理全部闪卡 (${cards.length})`}
      </button>
      {showAllList && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflowY: "auto" }}>
          {cards.map((c) => (
            <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px", borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", fontSize: 11 }}>
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.front}</span>
              <button className="or-btn" style={{ height: 22, padding: "0 6px", fontSize: 10 }} onClick={() => onJumpToCard(c)}>p.{c.physicalPage}</button>
              <button className="or-btn" style={{ height: 22, padding: "0 6px", fontSize: 10, color: "var(--danger)" }} onClick={() => { if (window.confirm("确定删除这张闪卡吗？")) onDeleteCard(c); }}>删除</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
