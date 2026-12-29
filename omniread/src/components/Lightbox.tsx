import React, { useState } from "react";

interface LightboxProps {
  imageDataUrl: string;
  title: string;
  onClose: () => void;
}

export const Lightbox: React.FC<LightboxProps> = ({ imageDataUrl, title, onClose }) => {
  const [zoom, setZoom] = useState(1);
  const [rotate, setRotate] = useState(0);
  const [contrast, setContrast] = useState(100);
  const [showGrid, setShowGrid] = useState(false);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 90,
        background: "rgba(0,0,0,0.92)",
        color: "#fff",
        display: "flex",
        flexDirection: "column"
      }}
    >
      <div
        style={{
          height: 46,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 14px",
          borderBottom: "1px solid rgba(255,255,255,0.12)",
          gap: 8,
          fontSize: 12
        }}
      >
        <span style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          🔍 {title}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <button className="or-btn" onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}>－</button>
          <span className="tabular-nums">{Math.round(zoom * 100)}%</span>
          <button className="or-btn" onClick={() => setZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}>＋</button>
          <button className="or-btn" onClick={() => setRotate((r) => (r + 90) % 360)}>↻ 90°</button>
          <button
            className={`or-btn ${showGrid ? "or-btn-primary" : ""}`}
            onClick={() => setShowGrid((g) => !g)}
          >
            # 标尺网格
          </button>
          <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span>对比度</span>
            <input
              type="range"
              min={60}
              max={200}
              value={contrast}
              onChange={(e) => setContrast(Number(e.target.value))}
              style={{ width: 80 }}
            />
          </label>
          <button className="or-btn" onClick={onClose}>✕ 关闭</button>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          position: "relative",
          overflow: "auto",
          display: "flex",
          alignItems: "center",
          justifyContent: "center"
        }}
      >
        <img
          src={imageDataUrl}
          alt={title}
          style={{
            maxWidth: "94%",
            maxHeight: "94%",
            transform: `scale(${zoom}) rotate(${rotate}deg)`,
            filter: `contrast(${contrast}%)`,
            transition: "transform 160ms ease"
          }}
        />
        {showGrid && (
          <div
            style={{
              position: "fixed",
              inset: "46px 0 0 0",
              pointerEvents: "none",
              backgroundImage:
                "linear-gradient(to right, rgba(56,189,248,0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,189,248,0.35) 1px, transparent 1px)",
              backgroundSize: "40px 40px"
            }}
          />
        )}
      </div>
    </div>
  );
};
