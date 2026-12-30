import React, { useCallback, useEffect, useRef } from "react";
import { EraserMode, InkPoint, InkStroke, PenToolType } from "../types/schema";
import { simplifyInkPoints } from "../core/inkStore";

interface InkLayerProps {
  docId: string;
  pageNumber: number;
  width: number;
  height: number;
  visible: boolean;
  tool: PenToolType;
  eraserMode: EraserMode;
  color: string;
  penSize: number; // px at nominal 612px width
  pressureGamma: number;
  palmGuard: boolean;
  strokes: InkStroke[];
  currentAudioOffsetSec: number | null;
  onAddStroke: (stroke: InkStroke) => void;
  onDeleteStroke: (stroke: InkStroke) => void;
  onToggleTape: (stroke: InkStroke) => void;
  onJumpAudio: (offsetSec: number) => void;
}

function drawStrokeOnCtx(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  w: number,
  h: number,
  gamma: number
): void {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = stroke.blendMode;
  ctx.globalAlpha = stroke.tool === "tape" && stroke.tapeRevealed ? 0.14 : stroke.opacity;
  ctx.strokeStyle = stroke.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const baseWidth = Math.max(1.2, stroke.widthRatio * w);

  if (stroke.tool === "tape") {
    const xs = stroke.points.map((p) => p.x * w);
    const ys = stroke.points.map((p) => p.y * h);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const pad = Math.max(8, baseWidth * 1.4);
    ctx.fillStyle = stroke.color;
    ctx.beginPath();
    ctx.roundRect(minX - pad, minY - pad * 0.6, Math.max(24, maxX - minX + pad * 2), Math.max(18, maxY - minY + pad * 1.2), 6);
    ctx.fill();
    if (!stroke.tapeRevealed) {
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = "rgba(255,255,255,0.65)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (stroke.tool === "dashed") {
    ctx.setLineDash([baseWidth * 3, baseWidth * 2.2]);
  }

  if (stroke.points.length === 1) {
    const pt = stroke.points[0];
    ctx.fillStyle = stroke.color;
    ctx.beginPath();
    ctx.arc(pt.x * w, pt.y * h, baseWidth * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  for (let i = 1; i < stroke.points.length; i++) {
    const p0 = stroke.points[i - 1];
    const p1 = stroke.points[i];
    const curvedP = Math.pow(Math.max(0.05, Math.min(1, p1.p)), gamma);
    const widthMult = stroke.tool === "pen" ? 0.55 + curvedP * 0.95 : 1;
    ctx.lineWidth = baseWidth * widthMult;
    ctx.beginPath();
    ctx.moveTo(p0.x * w, p0.y * h);
    ctx.lineTo(p1.x * w, p1.y * h);
    ctx.stroke();
  }
  ctx.restore();
}

export const InkLayer: React.FC<InkLayerProps> = ({
  docId,
  pageNumber,
  width,
  height,
  visible,
  tool,
  eraserMode,
  color,
  penSize,
  pressureGamma,
  palmGuard,
  strokes,
  currentAudioOffsetSec,
  onAddStroke,
  onDeleteStroke,
  onToggleTape,
  onJumpAudio
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activePtsRef = useRef<InkPoint[]>([]);
  const laserTrailsRef = useRef<Array<{ points: Array<{ x: number; y: number }>; endedAt: number | null }>>([]);
  const laserRafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const isDrawingRef = useRef<boolean>(false);

  const redraw = useCallback(
    (livePoints?: InkPoint[], predicted?: InkPoint[]) => {
      const c = canvasRef.current;
      if (!c) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.max(1, Math.round(width * dpr));
      const targetH = Math.max(1, Math.round(height * dpr));
      if (c.width !== targetW || c.height !== targetH) {
        c.width = targetW;
        c.height = targetH;
      }
      // Do not use { desynchronized: true } on transparent overlay canvases:
      // on Windows WebView2 / some GPUs it renders an opaque solid-black surface hiding the PDF.
      const ctx = c.getContext("2d", { alpha: true });
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (!visible) return;

      for (const s of strokes) {
        drawStrokeOnCtx(ctx, s, width, height, pressureGamma);
      }

      if (livePoints && livePoints.length > 0 && tool !== "select" && tool !== "eraser" && tool !== "excerpt" && tool !== "laser") {
        const preview: InkStroke = {
          schemaVersion: 1,
          id: "live",
          docId,
          physicalPage: pageNumber,
          tool,
          color: tool === "tape" ? "#475569" : color,
          widthRatio: (tool === "highlighter" ? penSize * 3.8 : penSize) / 612,
          opacity: tool === "highlighter" ? 0.34 : tool === "tape" ? 0.92 : 1,
          blendMode: tool === "highlighter" ? "multiply" : "source-over",
          points: predicted && predicted.length > 0 ? [...livePoints, ...predicted] : livePoints,
          createdAt: Date.now(),
          updatedAt: Date.now()
        };
        drawStrokeOnCtx(ctx, preview, width, height, pressureGamma);
      }

      // Draw ephemeral fading laser pen trails (disappear ~1.4s after pen lift)
      const nowMs = Date.now();
      const FADE_DELAY_MS = 500;
      const FADE_DUR_MS = 900;
      laserTrailsRef.current = laserTrailsRef.current.filter((tr) => {
        if (tr.endedAt === null) return true;
        return nowMs - tr.endedAt < FADE_DELAY_MS + FADE_DUR_MS;
      });
      for (const tr of laserTrailsRef.current) {
        if (tr.points.length < 2) continue;
        let alpha = 1;
        if (tr.endedAt !== null) {
          const elapsed = nowMs - tr.endedAt;
          if (elapsed > FADE_DELAY_MS) {
            alpha = Math.max(0, 1 - (elapsed - FADE_DELAY_MS) / FADE_DUR_MS);
          }
        }
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = "#ef4444";
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.shadowColor = "rgba(239, 68, 68, 0.9)";
        ctx.shadowBlur = 10;
        ctx.lineWidth = Math.max(3, penSize * 1.15);
        ctx.beginPath();
        ctx.moveTo(tr.points[0].x * width, tr.points[0].y * height);
        for (let i = 1; i < tr.points.length; i++) {
          ctx.lineTo(tr.points[i].x * width, tr.points[i].y * height);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = "#fff5f5";
        ctx.lineWidth = Math.max(1.2, penSize * 0.42);
        ctx.stroke();
        ctx.restore();
      }
    },
    [width, height, visible, strokes, pressureGamma, tool, docId, pageNumber, color, penSize]
  );

  const kickLaserLoop = useCallback(() => {
    if (laserRafRef.current !== null) return;
    const step = () => {
      redraw();
      if (laserTrailsRef.current.length > 0) {
        laserRafRef.current = window.requestAnimationFrame(step);
      } else {
        laserRafRef.current = null;
      }
    };
    laserRafRef.current = window.requestAnimationFrame(step);
  }, [redraw]);

  useEffect(() => {
    return () => {
      if (laserRafRef.current !== null) window.cancelAnimationFrame(laserRafRef.current);
    };
  }, []);

  useEffect(() => {
    redraw();
  }, [redraw]);

  const hitTestStroke = (nx: number, ny: number, filterHighlightOnly: boolean): InkStroke | null => {
    const tol = 0.022;
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      if (filterHighlightOnly && s.tool !== "highlighter") continue;
      if (s.tool === "tape") {
        const xs = s.points.map((p) => p.x);
        const ys = s.points.map((p) => p.y);
        if (nx >= Math.min(...xs) - 0.02 && nx <= Math.max(...xs) + 0.02 && ny >= Math.min(...ys) - 0.02 && ny <= Math.max(...ys) + 0.02) {
          return s;
        }
        continue;
      }
      for (const pt of s.points) {
        if (Math.hypot(pt.x - nx, pt.y - ny) <= tol) return s;
      }
    }
    return null;
  };

  const toNormPoint = (ev: PointerEvent, prevPt?: InkPoint): InkPoint => {
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
    const t = Math.max(0, Date.now() - startTimeRef.current);
    let p = ev.pressure;
    // Velocity-simulated pressure for mouse or non-pressure third-party stylus
    if (!Number.isFinite(p) || p <= 0 || p === 0.5) {
      if (prevPt) {
        const dist = Math.hypot(x - prevPt.x, y - prevPt.y);
        const dt = Math.max(1, t - prevPt.t);
        const speed = dist / dt;
        p = Math.max(0.2, Math.min(0.95, 0.9 - speed * 140));
      } else {
        p = 0.65;
      }
    }
    return { x, y, p, t };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!visible) return;
    if (palmGuard && e.pointerType === "touch") return;

    const native = e.nativeEvent;
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    const nx = (native.clientX - rect.left) / Math.max(1, rect.width);
    const ny = (native.clientY - rect.top) / Math.max(1, rect.height);

    // In select mode: clicking tape toggles reveal; clicking stroke with audio jumps to audio timestamp
    if (tool === "select") {
      const hit = hitTestStroke(nx, ny, false);
      if (hit?.tool === "tape") {
        e.stopPropagation();
        onToggleTape(hit);
      } else if (hit && typeof hit.audioOffsetSec === "number") {
        e.stopPropagation();
        onJumpAudio(hit.audioOffsetSec);
      }
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    c.setPointerCapture(e.pointerId);

    if (tool === "eraser") {
      if (eraserMode === "last_stroke") {
        const last = strokes[strokes.length - 1];
        if (last) onDeleteStroke(last);
        return;
      }
      const hit = hitTestStroke(nx, ny, eraserMode === "highlighter_only");
      if (hit) onDeleteStroke(hit);
      isDrawingRef.current = true;
      return;
    }

    isDrawingRef.current = true;
    startTimeRef.current = Date.now();
    const first = toNormPoint(native);
    if (tool === "laser") {
      laserTrailsRef.current.push({ points: [{ x: first.x, y: first.y }], endedAt: null });
      kickLaserLoop();
      return;
    }
    activePtsRef.current = [first];
    redraw(activePtsRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const native = e.nativeEvent;

    if (tool === "eraser") {
      if (eraserMode === "last_stroke") return;
      const rect = canvasRef.current!.getBoundingClientRect();
      const nx = (native.clientX - rect.left) / Math.max(1, rect.width);
      const ny = (native.clientY - rect.top) / Math.max(1, rect.height);
      const hit = hitTestStroke(nx, ny, eraserMode === "highlighter_only");
      if (hit) onDeleteStroke(hit);
      return;
    }

    if (tool === "laser") {
      const curTrail = laserTrailsRef.current[laserTrailsRef.current.length - 1];
      if (curTrail && curTrail.endedAt === null) {
        const coalesced = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [native];
        for (const ev of coalesced) {
          const pt = toNormPoint(ev);
          curTrail.points.push({ x: pt.x, y: pt.y });
        }
        kickLaserLoop();
      }
      return;
    }

    const coalesced = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [native];
    for (const ev of coalesced) {
      const prev = activePtsRef.current[activePtsRef.current.length - 1];
      activePtsRef.current.push(toNormPoint(ev, prev));
    }
    const predictedRaw = typeof native.getPredictedEvents === "function" ? native.getPredictedEvents() : [];
    const predicted = predictedRaw.slice(0, 2).map((ev) => toNormPoint(ev, activePtsRef.current[activePtsRef.current.length - 1]));
    redraw(activePtsRef.current, predicted);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if already released
    }
    if (tool === "laser") {
      const curTrail = laserTrailsRef.current[laserTrailsRef.current.length - 1];
      if (curTrail && curTrail.endedAt === null) curTrail.endedAt = Date.now();
      kickLaserLoop();
      return;
    }
    if (tool === "eraser" || tool === "select" || tool === "excerpt") return;

    const rawPts = activePtsRef.current;
    activePtsRef.current = [];
    if (rawPts.length === 0) return;

    const simplified = simplifyInkPoints(rawPts, 0.0012);
    const now = Date.now();
    const stroke: InkStroke = {
      schemaVersion: 1,
      id: `ink_${now}_${Math.random().toString(36).slice(2, 7)}`,
      docId,
      physicalPage: pageNumber,
      tool,
      color: tool === "tape" ? "#475569" : color,
      widthRatio: (tool === "highlighter" ? penSize * 3.8 : penSize) / 612,
      opacity: tool === "highlighter" ? 0.34 : tool === "tape" ? 0.92 : 1,
      blendMode: tool === "highlighter" ? "multiply" : "source-over",
      points: simplified,
      tapeRevealed: tool === "tape" ? false : undefined,
      audioOffsetSec: currentAudioOffsetSec ?? undefined,
      createdAt: now,
      updatedAt: now
    };
    onAddStroke(stroke);
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: tool === "excerpt" || tool === "select" ? "none" : "auto",
        touchAction: tool === "select" || tool === "excerpt" ? "auto" : "none",
        cursor: tool === "select" ? "text" : tool === "eraser" ? "cell" : tool === "laser" ? "none" : "crosshair",
        zIndex: tool === "select" ? 4 : 8
      }}
    />
  );
};
