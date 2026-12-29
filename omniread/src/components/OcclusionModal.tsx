import React, { useRef, useState } from "react";
import type { NormalizedRect } from "../types/schema";

interface OcclusionModalProps {
  imageDataUrl: string;
  title: string;
  onSave: (masks: NormalizedRect[], prompt: string) => void;
  onClose: () => void;
}

/**
 * MarginNote / Anki-style Image Occlusion card builder.
 * Drag rectangles over anatomy labels, ECG intervals, or table cells to mask them.
 */
export const OcclusionModal: React.FC<OcclusionModalProps> = ({
  imageDataUrl,
  title,
  onSave,
  onClose
}) => {
  const [masks, setMasks] = useState<NormalizedRect[]>([]);
  const [draft, setDraft] = useState<NormalizedRect | null>(null);
  const [prompt, setPrompt] = useState<string>(`请回忆图中被遮挡的关键结构（${title}）`);
  const startRef = useRef<{ x: number; y: number } | null>(null);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 95,
        background: "rgba(15,23,42,0.82)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16
      }}
    >
      <div
        style={{
          width: "min(94vw, 760px)",
          maxHeight: "92vh",
          background: "var(--surface-panel)",
          border: "1px solid var(--border-subtle)",
          borderRadius: 16,
          boxShadow: "var(--shadow-float)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden"
        }}
      >
        <div
          style={{
            padding: "10px 14px",
            borderBottom: "1px solid var(--border-subtle)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: 13,
            fontWeight: 700
          }}
        >
          <span>🩹 制作图片遮挡卡（在图上拖拉矩形遮挡答案）</span>
          <button className="or-btn" onClick={onClose}>✕</button>
        </div>

        <div style={{ padding: 12, flex: 1, overflow: "auto", display: "flex", flexDirection: "column", gap: 10 }}>
          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="卡片正面提示..."
            style={{
              height: 32,
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              background: "var(--surface-elevated)",
              color: "var(--text-primary)",
              padding: "0 10px",
              fontSize: 12
            }}
          />

          <div
            style={{
              position: "relative",
              alignSelf: "center",
              maxWidth: "100%",
              cursor: "crosshair",
              userSelect: "none",
              touchAction: "none"
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              const r = e.currentTarget.getBoundingClientRect();
              const x = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
              const y = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
              startRef.current = { x, y };
              setDraft({ x, y, w: 0, h: 0 });
            }}
            onPointerMove={(e) => {
              if (!startRef.current) return;
              const r = e.currentTarget.getBoundingClientRect();
              const x = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
              const y = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
              const s = startRef.current;
              setDraft({
                x: Math.min(s.x, x),
                y: Math.min(s.y, y),
                w: Math.abs(x - s.x),
                h: Math.abs(y - s.y)
              });
            }}
            onPointerUp={(e) => {
              if (!startRef.current) return;
              try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
              if (draft && draft.w > 0.025 && draft.h > 0.025) {
                setMasks((prev) => [...prev, draft]);
              }
              startRef.current = null;
              setDraft(null);
            }}
          >
            <img
              src={imageDataUrl}
              alt="occlusion-source"
              draggable={false}
              style={{ display: "block", maxWidth: "100%", maxHeight: "56vh", borderRadius: 8, background: "#fff" }}
            />
            {masks.map((m, idx) => (
              <div
                key={idx}
                onClick={(e) => {
                  e.stopPropagation();
                  setMasks((prev) => prev.filter((_, i) => i !== idx));
                }}
                title="点击删除此遮挡框"
                style={{
                  position: "absolute",
                  left: `${m.x * 100}%`,
                  top: `${m.y * 100}%`,
                  width: `${m.w * 100}%`,
                  height: `${m.h * 100}%`,
                  background: "rgba(37, 99, 235, 0.85)",
                  border: "2px solid #fff",
                  borderRadius: 4,
                  color: "#fff",
                  fontSize: 11,
                  fontWeight: 700,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer"
                }}
              >
                {idx + 1}
              </div>
            ))}
            {draft && (
              <div
                style={{
                  position: "absolute",
                  left: `${draft.x * 100}%`,
                  top: `${draft.y * 100}%`,
                  width: `${draft.w * 100}%`,
                  height: `${draft.h * 100}%`,
                  background: "rgba(245, 158, 11, 0.45)",
                  border: "2px dashed #f59e0b",
                  borderRadius: 4,
                  pointerEvents: "none"
                }}
              />
            )}
          </div>
        </div>

        <div
          style={{
            padding: "10px 14px",
            borderTop: "1px solid var(--border-subtle)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center"
          }}
        >
          <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>
            已添加 {masks.length} 个遮挡框（点击蓝色框可移除）
          </span>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="or-btn" onClick={() => setMasks([])}>清空</button>
            <button
              className="or-btn or-btn-primary"
              disabled={masks.length === 0}
              onClick={() => onSave(masks, prompt.trim() || "图片遮挡回忆")}
            >
              生成图片遮挡卡
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
