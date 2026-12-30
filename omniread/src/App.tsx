import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  BlockRecord,
  CanvasNode,
  DocumentRecord,
  EraserMode,
  FlashcardRecord,
  FsrsRating,
  InkStroke,
  JumpEntry,
  LocaleId,
  NormalizedRect,
  PenToolType,
  ThemeId
} from "./types/schema";
import { computeFileFingerprint } from "./core/fingerprint";
import { defaultPageOffset, getLogicalPageLabel, resolvePhysicalPageInput } from "./core/pageLabels";
import { cleanExtractedText } from "./core/textCleaner";
import { UndoManager } from "./core/undoManager";
import { PageBitmapLRU } from "./core/lruCache";
import {
  buildSidecarMarkdown,
  deleteDocumentFromLibrary,
  downloadTextFile,
  exportSidecarJson,
  loadAllDocuments,
  loadBlocksForDoc,
  loadLocalBlob,
  requestStoragePersistence,
  saveBlockRecord,
  saveDocumentRecord,
  saveLocalBlob
} from "./core/walStore";
import {
  deleteAudioBlob,
  loadAudioBlob,
  loadCanvasNodes,
  loadFlashcards,
  loadInkStrokes,
  saveAudioBlob,
  saveCanvasNode,
  saveFlashcard,
  saveInkStroke
} from "./core/inkStore";
import { createInitialFsrsState, scheduleFsrs } from "./core/fsrs";
import { applySmartDarkToCanvas } from "./core/smartDark";
import { buildSamplePdfBytes } from "./core/samplePdf";
import { t } from "./core/i18n";
import { InkLayer } from "./components/InkLayer";
import { Lightbox } from "./components/Lightbox";
import { CanvasView } from "./components/CanvasView";
import { FsrsView } from "./components/FsrsView";
import { ToolsDrawer } from "./components/ToolsDrawer";
import { OcclusionModal } from "./components/OcclusionModal";
import { searchPdfAllPages } from "./core/pdfSearch";
import { loadSupabaseCfg, saveSupabaseCfg, syncWithYakaobangSupabase } from "./core/supabaseSync";
import { SyncDeltaItem, enqueueDelta, loadDeltaQueue } from "./core/syncEngine";
import { QuickCaptureItem, SavedWorkspace, loadQuickInbox, loadWorkspaces, saveQuickInbox, saveWorkspaces } from "./core/workspaceStore";
import { DictEntry } from "./core/offlineDict";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const WORKER_POLYFILL_HEADER = `if(typeof Promise.withResolvers!=="function"){Promise.withResolvers=function(){var r,j,p=new Promise(function(a,b){r=a;j=b});return{promise:p,resolve:r,reject:j}}}if(typeof Object.hasOwn!=="function"){Object.hasOwn=function(o,k){return Object.prototype.hasOwnProperty.call(o,k)}}if(typeof URL.parse!=="function"){URL.parse=function(u,b){try{return new URL(u,b)}catch(e){return null}}}\n`;

let workerBlobUrlCache: string | null = null;
async function ensureCompatiblePdfWorker(): Promise<void> {
  if (workerBlobUrlCache) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerBlobUrlCache;
    return;
  }
  try {
    // Bypass Android Capacitor / WebView .mjs MIME-type issues AND inject ES2024 polyfills into worker scope
    const res = await fetch(pdfWorkerUrl);
    if (res.ok) {
      const code = await res.text();
      if (code.length > 1000) {
        const blob = new Blob([WORKER_POLYFILL_HEADER + code], { type: "text/javascript" });
        workerBlobUrlCache = URL.createObjectURL(blob);
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerBlobUrlCache;
      }
    }
  } catch {
    // Keep original pdfWorkerUrl
  }
}

async function loadPdfDocumentFast(bytes: Uint8Array, timeoutMs = 20000): Promise<pdfjsLib.PDFDocumentProxy> {
  const attempt = async () => {
    const task = pdfjsLib.getDocument({
      data: bytes,
      useSystemFonts: true,
      disableAutoFetch: true
    });
    let timer: number | undefined;
    try {
      return await Promise.race([
        task.promise,
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => {
            try { task.destroy(); } catch {}
            reject(new Error("PDF 解析超时，请重试或换用较小文件"));
          }, timeoutMs);
        })
      ]);
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
    }
  };
  try {
    return await attempt();
  } catch (err) {
    // Retry once after ensuring Blob JS worker (fixes Android WebView .mjs MIME issues)
    await ensureCompatiblePdfWorker();
    try {
      return await attempt();
    } catch {
      throw err;
    }
  }
}

const HIGHLIGHT_COLORS = [
  { key: "yellow", css: "rgba(253, 224, 71, 0.45)", ink: "#eab308" },
  { key: "green", css: "rgba(134, 239, 172, 0.45)", ink: "#16a34a" },
  { key: "blue", css: "rgba(147, 197, 253, 0.45)", ink: "#2563eb" },
  { key: "pink", css: "rgba(249, 168, 212, 0.45)", ink: "#e11d48" },
  { key: "dark", css: "rgba(15, 23, 42, 0.35)", ink: "#0f172a" }
] as const;

function colorCss(key: string): string {
  return HIGHLIGHT_COLORS.find((c) => c.key === key)?.css ?? HIGHLIGHT_COLORS[0].css;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function formatClockSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

interface PdfPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  docId: string;
  pageNumber: number;
  zoom: number;
  smartDark: boolean;
  theme: ThemeId;
  cropInsetX: number;
  cropInsetY: number;
  virtualMargin: boolean;
  lru: PageBitmapLRU;
  isNearViewport: boolean;
  blocks: BlockRecord[];
  strokes: InkStroke[];
  inkVisible: boolean;
  tool: PenToolType;
  eraserMode: EraserMode;
  inkColor: string;
  penSize: number;
  pressureGamma: number;
  palmGuard: boolean;
  currentAudioOffsetSec: number | null;
  pulseBlockId: string | null;
  onSelectBlock: (blockId: string) => void;
  onAddStroke: (stroke: InkStroke) => void;
  onDeleteStroke: (stroke: InkStroke) => void;
  onToggleTape: (stroke: InkStroke) => void;
  onJumpAudio: (offsetSec: number) => void;
  onCreateExcerpt: (pageNumber: number, rect: NormalizedRect, imageDataUrl: string) => void;
  onUpdateLruLabel: () => void;
}

const PdfPageView: React.FC<PdfPageCanvasProps> = ({
  pdfDoc,
  docId,
  pageNumber,
  zoom,
  smartDark,
  theme,
  cropInsetX,
  cropInsetY,
  virtualMargin,
  lru,
  isNearViewport,
  blocks,
  strokes,
  inkVisible,
  tool,
  eraserMode,
  inkColor,
  penSize,
  pressureGamma,
  palmGuard,
  currentAudioOffsetSec,
  pulseBlockId,
  onSelectBlock,
  onAddStroke,
  onDeleteStroke,
  onToggleTape,
  onJumpAudio,
  onCreateExcerpt,
  onUpdateLruLabel
}) => {
  const hostCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: Math.round(612 * zoom), h: Math.round(792 * zoom) });
  const [excerptBox, setExcerptBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const excerptStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    // Do NOT call pdfDoc.getPage for far off-screen pages (prevents massive lag on large PDF jumps!)
    if (!isNearViewport) return;
    let cancelled = false;
    const draw = async () => {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;
      const vp = page.getViewport({ scale: zoom });
      setSize({ w: Math.round(vp.width), h: Math.round(vp.height) });

      const cacheKey = `${docId}::${pageNumber}@${zoom.toFixed(2)}@${smartDark ? theme : "norm"}`;
      let offscreen = lru.get(cacheKey);
      if (!offscreen) {
        offscreen = document.createElement("canvas");
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const renderVp = page.getViewport({ scale: zoom * dpr });
        offscreen.width = Math.round(renderVp.width);
        offscreen.height = Math.round(renderVp.height);
        const ctx = offscreen.getContext("2d");
        if (!ctx) return;
        try { renderTaskRef.current?.cancel(); } catch {}
        const task = page.render({ canvasContext: ctx, viewport: renderVp });
        renderTaskRef.current = task;
        await task.promise;
        if (renderTaskRef.current === task) renderTaskRef.current = null;
        if (cancelled) return;
        if (smartDark) {
          const isOled = theme === "oled-dark";
          applySmartDarkToCanvas(
            offscreen,
            isOled ? [10, 11, 14] : [30, 33, 40],
            [229, 231, 235]
          );
        }
        lru.set(cacheKey, offscreen);
        onUpdateLruLabel();
      }

      const host = hostCanvasRef.current;
      if (!host || cancelled) return;
      host.width = offscreen.width;
      host.height = offscreen.height;
      const hctx = host.getContext("2d");
      if (hctx) hctx.drawImage(offscreen, 0, 0);

      // Build lightweight selectable transparent text layer (allows mouse drag-select & copy)
      const tl = textLayerRef.current;
      if (tl && !cancelled) {
        const textContent = await page.getTextContent().catch(() => null);
        if (!textContent || cancelled) return;
        tl.innerHTML = "";
        const frag = document.createDocumentFragment();
        for (const item of textContent.items) {
          if (!("str" in item) || !item.str) continue;
          const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
          const fontH = Math.hypot(tx[2], tx[3]) || (item.height || 10) * zoom;
          const span = document.createElement("span");
          span.textContent = item.str;
          span.style.left = `${tx[4]}px`;
          span.style.top = `${tx[5] - fontH * 0.85}px`;
          span.style.fontSize = `${Math.max(4, fontH)}px`;
          span.style.lineHeight = "1";
          if (item.width && item.width > 0) {
            span.style.width = `${item.width * zoom}px`;
          }
          frag.appendChild(span);
        }
        tl.appendChild(frag);
      }
    };
    draw().catch(() => {});
    return () => {
      cancelled = true;
      try { renderTaskRef.current?.cancel(); } catch {}
    };
  }, [pdfDoc, docId, pageNumber, zoom, smartDark, theme, isNearViewport, lru, onUpdateLruLabel]);

  const clipPath = cropInsetX > 0 || cropInsetY > 0
    ? `inset(${cropInsetY * 100}% ${cropInsetX * 100}% ${cropInsetY * 100}% ${cropInsetX * 100}%)`
    : undefined;

  return (
    <div
      id={`or-page-${pageNumber}`}
      data-page={pageNumber}
      className="or-page-shell"
      style={{
        width: size.w + (virtualMargin ? 220 : 0),
        height: size.h,
        clipPath,
        backgroundImage: virtualMargin
          ? "radial-gradient(var(--border-subtle) 1px, transparent 1px)"
          : undefined,
        backgroundSize: virtualMargin ? "18px 18px" : undefined
      }}
    >
      {isNearViewport ? (
        <canvas
          ref={hostCanvasRef}
          style={{ width: size.w, height: "100%", display: "block" }}
        />
      ) : (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--text-secondary)",
            fontSize: 12
          }}
        >
          p.{pageNumber}
        </div>
      )}

      {isNearViewport && (
        <div
          ref={textLayerRef}
          className="or-text-layer"
          style={{
            width: size.w,
            height: size.h,
            pointerEvents: tool === "select" ? "auto" : "none"
          }}
        />
      )}

      {blocks.map((b) =>
        b.rects.map((r, idx) => (
          <div
            key={`${b.id}_${idx}`}
            onClick={() => onSelectBlock(b.id)}
            title={b.text}
            className={`or-hl-rect ${pulseBlockId === b.id ? "or-pulse" : ""}`}
            style={{
              left: `${r.x * 100}%`,
              top: `${r.y * 100}%`,
              width: `${Math.max(r.w, 0.02) * 100}%`,
              height: `${Math.max(r.h, 0.015) * 100}%`,
              backgroundColor: colorCss(b.color),
              zIndex: 5
            }}
          />
        ))
      )}

      {isNearViewport && (
        <InkLayer
          docId={docId}
          pageNumber={pageNumber}
          width={size.w + (virtualMargin ? 220 : 0)}
          height={size.h}
          visible={inkVisible}
          tool={tool}
          eraserMode={eraserMode}
          color={inkColor}
          penSize={penSize}
          pressureGamma={pressureGamma}
          palmGuard={palmGuard}
          strokes={strokes}
          currentAudioOffsetSec={currentAudioOffsetSec}
          onAddStroke={onAddStroke}
          onDeleteStroke={onDeleteStroke}
          onToggleTape={onToggleTape}
          onJumpAudio={onJumpAudio}
        />
      )}
      {isNearViewport && tool === "excerpt" && (
        <div
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            const r = e.currentTarget.getBoundingClientRect();
            const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
            const ny = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
            excerptStartRef.current = { x: nx, y: ny };
            setExcerptBox({ x: nx, y: ny, w: 0, h: 0 });
          }}
          onPointerMove={(e) => {
            if (!excerptStartRef.current) return;
            const r = e.currentTarget.getBoundingClientRect();
            const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
            const ny = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
            const s = excerptStartRef.current;
            setExcerptBox({
              x: Math.min(s.x, nx),
              y: Math.min(s.y, ny),
              w: Math.abs(nx - s.x),
              h: Math.abs(ny - s.y)
            });
          }}
          onPointerUp={(e) => {
            if (!excerptStartRef.current) return;
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
            const box = excerptBox;
            excerptStartRef.current = null;
            setExcerptBox(null);
            if (!box || box.w < 0.03 || box.h < 0.02) return;
            const host = hostCanvasRef.current;
            let dataUrl = "";
            if (host && host.width > 0 && host.height > 0) {
              const sx = Math.round(box.x * host.width);
              const sy = Math.round(box.y * host.height);
              const sw = Math.max(1, Math.round(box.w * host.width));
              const sh = Math.max(1, Math.round(box.h * host.height));
              const crop = document.createElement("canvas");
              crop.width = sw;
              crop.height = sh;
              const cctx = crop.getContext("2d");
              if (cctx) {
                cctx.drawImage(host, sx, sy, sw, sh, 0, 0, sw, sh);
                dataUrl = crop.toDataURL("image/png");
              }
            }
            onCreateExcerpt(pageNumber, box, dataUrl);
          }}
          style={{ position: "absolute", inset: 0, zIndex: 12, cursor: "crosshair", touchAction: "none" }}
        >
          {excerptBox && (
            <div
              style={{
                position: "absolute",
                left: `${excerptBox.x * 100}%`,
                top: `${excerptBox.y * 100}%`,
                width: `${excerptBox.w * 100}%`,
                height: `${excerptBox.h * 100}%`,
                border: "2px dashed var(--accent-brand)",
                background: "rgba(37, 99, 235, 0.14)",
                borderRadius: 4,
                pointerEvents: "none"
              }}
            />
          )}
        </div>
      )}
    </div>
  );
};

export default function App() {
  const [theme, setTheme] = useState<ThemeId>(() => (localStorage.getItem("or_theme") as ThemeId) || "light");
  const [locale, setLocale] = useState<LocaleId>(() => (localStorage.getItem("or_locale") as LocaleId) || "zh");
  const [leftOpen, setLeftOpen] = useState<boolean>(() => window.innerWidth >= 768);
  const [rightOpen, setRightOpen] = useState<boolean>(() => window.innerWidth >= 1024);
  const [rightTab, setRightTab] = useState<"outline" | "canvas" | "fsrs">("outline");
  const [smartDark, setSmartDark] = useState<boolean>(false);
  const [showInkBar, setShowInkBar] = useState<boolean>(true);

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [activeDoc, setActiveDoc] = useState<DocumentRecord | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [blocks, setBlocks] = useState<BlockRecord[]>([]);
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [canvasNodes, setCanvasNodes] = useState<CanvasNode[]>([]);
  const [flashcards, setFlashcards] = useState<FlashcardRecord[]>([]);

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageInput, setPageInput] = useState<string>("1");
  const [zoom, setZoom] = useState<number>(1.2);
  const [lockHorizontal, setLockHorizontal] = useState<boolean>(false);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const panDragRef = useRef<{ active: boolean; started: boolean; startX: number; startY: number; startLeft: number; startTop: number }>({
    active: false,
    started: false,
    startX: 0,
    startY: 0,
    startLeft: 0,
    startTop: 0
  });
  const [cropEnabled, setCropEnabled] = useState<boolean>(false);
  const [virtualMargin, setVirtualMargin] = useState<boolean>(false);
  const [occlusionBlock, setOcclusionBlock] = useState<BlockRecord | null>(null);
  const [leftTab, setLeftTab] = useState<"docs" | "toc">("docs");
  const [tocItems, setTocItems] = useState<Array<{ id: string; title: string; physicalPage: number }>>([]);
  const [tocDraftTitle, setTocDraftTitle] = useState<string>("");
  const [laserPos, setLaserPos] = useState<{ x: number; y: number } | null>(null);
  const [activeColor, setActiveColor] = useState<string>("yellow");
  const [noteDraft, setNoteDraft] = useState<string>("");
  const [pulseBlockId, setPulseBlockId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [blockColorFilter, setBlockColorFilter] = useState<string>("all");
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [bootError, setBootError] = useState<string>("");
  const [lruMb, setLruMb] = useState<string>("0.0");
  const [externalUpdated, setExternalUpdated] = useState<boolean>(false);
  const [undoVersion, setUndoVersion] = useState<number>(0);

  // Ink tools state
  const [penTool, setPenTool] = useState<PenToolType>("select");
  const springPrevToolRef = useRef<PenToolType | null>(null);
  const [eraserMode, setEraserMode] = useState<EraserMode>("stroke");
  const [inkColor, setInkColor] = useState<string>("#2563eb");
  const [penSize, setPenSize] = useState<number>(3);
  const [pressureGamma, setPressureGamma] = useState<number>(1.0);
  const [inkVisible, setInkVisible] = useState<boolean>(true);
  const [palmGuard, setPalmGuard] = useState<boolean>(false);

  // Lightbox state
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);

  // Audio recorder state
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingSec, setRecordingSec] = useState<number>(0);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [pendingAudio, setPendingAudio] = useState<{ blob: Blob; url: string } | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioRafRef = useRef<number | null>(null);
  const recStartRef = useRef<number>(0);

  // Idle-aware study timer (pauses after 3 min inactivity)
  const [studySec, setStudySec] = useState<number>(0);
  const [isIdle, setIsIdle] = useState<boolean>(false);
  const lastActiveRef = useRef<number>(Date.now());

  // Stage 4: tools, workspaces, inbox, delta queue, split sync scroll & collapse mode
  const [toolsOpen, setToolsOpen] = useState<boolean>(false);
  const [splitMode, setSplitMode] = useState<boolean>(false);
  const [syncOffset, setSyncOffset] = useState<number>(1);
  const [collapseMode, setCollapseMode] = useState<boolean>(false);
  const [workspaces, setWorkspaces] = useState<SavedWorkspace[]>(() => loadWorkspaces());
  const [inbox, setInbox] = useState<QuickCaptureItem[]>(() => loadQuickInbox());
  const [deltas, setDeltas] = useState<SyncDeltaItem[]>(() => loadDeltaQueue());

  const [jumpStack, setJumpStack] = useState<JumpEntry[]>([]);
  const [jumpIdx, setJumpIdx] = useState<number>(-1);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeFileHandleRef = useRef<FileSystemFileHandle | null>(null);
  const lastSelectionRef = useRef<{ text: string; page: number; rects: NormalizedRect[]; at: number } | null>(null);
  const lruRef = useRef<PageBitmapLRU>(new PageBitmapLRU());
  const undoRef = useRef<UndoManager>(new UndoManager(200));

  // Snapshot real PDF text selection continuously so clicking toolbar/sidebar buttons never loses exact highlight coordinates
  useEffect(() => {
    const captureSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
      const raw = sel.toString();
      if (!raw || !raw.trim()) return;
      const range = sel.getRangeAt(0);
      const startEl = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement) as HTMLElement | null;
      const pageShell = startEl?.closest(".or-page-shell") as HTMLElement | null;
      if (!pageShell) return;
      const pageNum = Number(pageShell.dataset.page);
      if (!Number.isFinite(pageNum) || pageNum < 1) return;
      const shellRect = pageShell.getBoundingClientRect();
      if (shellRect.width <= 0 || shellRect.height <= 0) return;

      const list = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
      const source = list.length > 0 ? list : [range.getBoundingClientRect()].filter((r) => r.width > 1 && r.height > 1);
      const rawBoxes: NormalizedRect[] = source
        .map((r) => ({
          x: Math.max(0, Math.min(1, (r.left - shellRect.left) / shellRect.width)),
          y: Math.max(0, Math.min(1, (r.top - shellRect.top) / shellRect.height)),
          w: Math.max(0, Math.min(1, r.width / shellRect.width)),
          h: Math.max(0, Math.min(1, r.height / shellRect.height))
        }))
        .filter((r) => r.x < 1 && r.y < 1 && r.w > 0.002 && r.h > 0.002);

      if (rawBoxes.length === 0) return;
      rawBoxes.sort((a, b) => (Math.abs(a.y - b.y) > 0.008 ? a.y - b.y : a.x - b.x));
      const merged: NormalizedRect[] = [];
      for (const b of rawBoxes) {
        const prev = merged[merged.length - 1];
        if (prev && Math.abs(prev.y - b.y) <= 0.008 && b.x <= prev.x + prev.w + 0.025) {
          const right = Math.max(prev.x + prev.w, b.x + b.w);
          const bottom = Math.max(prev.y + prev.h, b.y + b.h);
          prev.y = Math.min(prev.y, b.y);
          prev.w = right - prev.x;
          prev.h = bottom - prev.y;
        } else {
          merged.push({ ...b });
        }
      }
      if (merged.length > 0) {
        lastSelectionRef.current = { text: raw, page: pageNum, rects: merged, at: Date.now() };
      }
    };
    document.addEventListener("selectionchange", captureSelection);
    return () => document.removeEventListener("selectionchange", captureSelection);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("or_theme", theme);
    if (theme === "soft-dark" || theme === "oled-dark") setSmartDark(true);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("or_locale", locale);
  }, [locale]);

  useEffect(() => {
    return undoRef.current.subscribe(() => setUndoVersion((v) => v + 1));
  }, []);

  // Native wheel zoom (Ctrl/Meta + Wheel or trackpad pinch) with scroll-position compensation
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      setZoom((prev) => {
        const next = Math.max(0.5, Math.min(3.5, Number((prev * factor).toFixed(2))));
        if (next === prev) return prev;
        const ratio = next / prev;
        window.requestAnimationFrame(() => {
          const el = viewportRef.current;
          if (!el) return;
          el.scrollTop = Math.max(0, (el.scrollTop + el.clientHeight / 2) * ratio - el.clientHeight / 2);
          if (lockHorizontal) {
            el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
          } else {
            el.scrollLeft = Math.max(0, (el.scrollLeft + el.clientWidth / 2) * ratio - el.clientWidth / 2);
          }
        });
        return next;
      });
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [lockHorizontal]);

  // Keep page horizontally centered when switching into fixed-center mode or changing zoom
  useEffect(() => {
    if (!lockHorizontal) return;
    const vp = viewportRef.current;
    if (!vp) return;
    const raf = window.requestAnimationFrame(() => {
      vp.scrollLeft = Math.max(0, (vp.scrollWidth - vp.clientWidth) / 2);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [lockHorizontal, zoom, activeDoc?.id, splitMode]);

  // Idle detection & real study timer
  useEffect(() => {
    const touch = () => {
      lastActiveRef.current = Date.now();
      setIsIdle(false);
    };
    window.addEventListener("pointerdown", touch, { passive: true });
    window.addEventListener("keydown", touch, { passive: true });
    window.addEventListener("wheel", touch, { passive: true });
    const iv = window.setInterval(() => {
      const idle = Date.now() - lastActiveRef.current > 3 * 60 * 1000;
      setIsIdle(idle);
      if (!idle && document.visibilityState === "visible") {
        setStudySec((s) => s + 1);
      }
    }, 1000);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      window.removeEventListener("wheel", touch);
      window.clearInterval(iv);
    };
  }, []);

  // Recording clock
  useEffect(() => {
    if (!isRecording) return;
    const iv = window.setInterval(() => {
      setRecordingSec(Math.floor((Date.now() - recStartRef.current) / 1000));
    }, 500);
    return () => window.clearInterval(iv);
  }, [isRecording]);

  const flashStatus = useCallback((msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg((cur) => (cur === msg ? "" : cur)), 2800);
  }, []);

  const updateLruLabel = useCallback(() => {
    setLruMb((lruRef.current.usedBytes / (1024 * 1024)).toFixed(1));
  }, []);

  const pushJump = useCallback((docId: string, physicalPage: number) => {
    setJumpStack((prev) => {
      const base = prev.slice(0, jumpIdx + 1);
      const top = base[base.length - 1];
      if (top && top.docId === docId && top.physicalPage === physicalPage) return base;
      const next = [...base, { docId, physicalPage, timestamp: Date.now() }].slice(-40);
      setJumpIdx(next.length - 1);
      return next;
    });
  }, [jumpIdx]);

  const scrollToPage = useCallback(
    (page: number, recordJump = true, pulseId?: string) => {
      if (!activeDoc) return;
      const clamped = Math.max(1, Math.min(activeDoc.physicalPageCount, page));
      if (recordJump && clamped !== currentPage) pushJump(activeDoc.id, currentPage);
      setCurrentPage(clamped);
      setPageInput(getLogicalPageLabel(clamped, activeDoc.pageOffset));
      const el = document.getElementById(`or-page-${clamped}`);
      if (el) {
        const bigJump = Math.abs(clamped - currentPage) > 3;
        el.scrollIntoView({ behavior: bigJump ? "auto" : "smooth", block: "start" });
      }
      if (pulseId) {
        setPulseBlockId(pulseId);
        window.setTimeout(() => setPulseBlockId((cur) => (cur === pulseId ? null : cur)), 1700);
      }
    },
    [activeDoc, currentPage, pushJump]
  );

  const openPdfBytes = useCallback(
    async (bytes: Uint8Array, fileName: string, mtimeMs = Date.now(), persistBlob = true) => {
      setBootError("");
      // Keep a lightweight copy only if we need to persist to IndexedDB in background (pdf.js may detach buffer)
      const blobCopy = persistBlob ? bytes.slice() : null;
      const fingerprint = await computeFileFingerprint(bytes);
      const loadedPdf = await loadPdfDocumentFast(bytes.slice());
      const existingDocs = await loadAllDocuments();
      const matched = existingDocs.find((d) => d.fingerprint === fingerprint);

      const docRec: DocumentRecord = matched
        ? { ...matched, fileName, physicalPageCount: loadedPdf.numPages, lastMtimeMs: mtimeMs, updatedAt: Date.now() }
        : {
            schemaVersion: 1,
            id: makeId("doc"),
            fingerprint,
            fileName,
            relativePath: fileName,
            format: "pdf",
            fileSize: bytes.byteLength,
            physicalPageCount: loadedPdf.numPages,
            pageOffset: defaultPageOffset(),
            lastMtimeMs: mtimeMs,
            lastPhysicalPage: 1,
            lastZoom: zoom,
            tags: [],
            syncState: "local_only",
            updatedAt: Date.now()
          };

      // Render PDF immediately without blocking on large IndexedDB blob writes (huge speedup on mobile!)
      lruRef.current.clear();
      setPdfDoc((old) => {
        old?.destroy().catch(() => {});
        return loadedPdf;
      });
      setActiveDoc(docRec);
      setCurrentPage(Math.min(loadedPdf.numPages, docRec.lastPhysicalPage || 1));
      setPageInput(getLogicalPageLabel(docRec.lastPhysicalPage || 1, docRec.pageOffset));

      // Save document metadata & large blob asynchronously in background
      saveDocumentRecord(docRec)
        .then(() => {
          loadAllDocuments().then(setDocs).catch(() => {});
        })
        .catch(() => {});
      if (blobCopy) {
        saveLocalBlob(docRec.id, blobCopy).catch(() => {
          flashStatus("本地缓存空间不足，本次仅临时打开");
        });
      }

      const [docBlocks, docStrokes, docNodes, docCards, storedAudio] = await Promise.all([
        loadBlocksForDoc(docRec.id),
        loadInkStrokes(docRec.id),
        loadCanvasNodes(docRec.id),
        loadFlashcards(docRec.id),
        loadAudioBlob(docRec.id)
      ]);
      // Load saved custom TOC entries or extract native outline
      try {
        const savedToc = localStorage.getItem(`or_toc_${docRec.id}`);
        if (savedToc) {
          setTocItems(JSON.parse(savedToc));
        } else {
          const outline = await loadedPdf.getOutline().catch(() => null);
          if (outline && outline.length > 0) {
            const parsed: Array<{ id: string; title: string; physicalPage: number }> = [];
            for (let i = 0; i < Math.min(outline.length, 40); i++) {
              const item = outline[i];
              let pNum = 1;
              if (Array.isArray(item.dest)) {
                try { pNum = (await loadedPdf.getPageIndex(item.dest[0] as never)) + 1; } catch {}
              }
              parsed.push({ id: `toc_${i}`, title: item.title || `章节 ${i + 1}`, physicalPage: pNum });
            }
            setTocItems(parsed);
          } else {
            setTocItems([]);
          }
        }
      } catch {
        setTocItems([]);
      }
      setBlocks(docBlocks);
      setStrokes(docStrokes);
      setCanvasNodes(docNodes);
      setFlashcards(docCards);
      setAudioUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return storedAudio ? URL.createObjectURL(storedAudio) : null;
      });
      setDocs(await loadAllDocuments());
      setExternalUpdated(false);
      updateLruLabel();
    },
    [zoom, updateLruLabel]
  );

  // Bootstrap (non-blocking persistence + visible error fallback so mobile never hangs silently)
  const runBootstrap = useCallback(async (isMounted: () => boolean) => {
    setBootError("");
    // Do NOT block PDF startup on storage persistence prompt
    requestStoragePersistence().catch(() => {});
    // Pre-warm Blob worker with ES2024 polyfills on Android / mobile WebView or older Chromium
    if (/Android|Mobile|Capacitor/i.test(navigator.userAgent) || !("withResolvers" in Promise)) {
      await ensureCompatiblePdfWorker();
    }
    const all = await loadAllDocuments();
    if (!isMounted()) return;
    setDocs(all);
    if (all.length > 0) {
      try {
        const cachedBytes = await loadLocalBlob(all[0].id);
        if (cachedBytes && cachedBytes.byteLength > 0 && isMounted()) {
          await openPdfBytes(cachedBytes, all[0].fileName, all[0].lastMtimeMs, false);
          return;
        }
      } catch (err) {
        console.warn("Failed to reopen cached PDF, falling back to sample:", err);
      }
    }
    if (isMounted()) {
      await openPdfBytes(buildSamplePdfBytes(), "OmniRead-Sample-3Pages.pdf", Date.now(), true);
      flashStatus(t(locale, "sampleLoaded"));
    }
  }, [openPdfBytes, flashStatus, locale]);

  useEffect(() => {
    let mounted = true;
    runBootstrap(() => mounted).catch((err) => {
      if (!mounted) return;
      setBootError(String(err?.message || err || "未知加载错误"));
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Listen for auth credentials pushed by parent Yakaobang app for silent zero-setup cloud sync
  const silentSyncTimerRef = useRef<number | null>(null);
  const silentSyncReadyRef = useRef<boolean>(false);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      const msg = ev.data;
      if (msg && msg.type === "YKB_SYNC_AUTH" && msg.email && msg.anonKey) {
        saveSupabaseCfg({
          baseUrl: String(msg.baseUrl || "https://kcmiyysstrpyeqqskxbh.supabase.co"),
          anonKey: String(msg.anonKey),
          token: String(msg.token || ""),
          email: String(msg.email)
        });
        silentSyncReadyRef.current = true;
      } else if (msg && msg.type === "YKB_OPEN_PDF_URL" && msg.fileUrl) {
        const fname = String(msg.fileName || "导入文档.pdf");
        flashStatus(`正在导入：${fname}...`);
        fetch(String(msg.fileUrl))
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.arrayBuffer();
          })
          .then((buf) => openPdfBytes(new Uint8Array(buf), fname, Date.now(), true))
          .then(() => flashStatus(`已导入并打开：${fname}`))
          .catch((err) => {
            setBootError(`外部 PDF 导入失败：${String(err?.message || err)}`);
          });
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [openPdfBytes, flashStatus]);

  // Silent debounced cloud sync (2s after any block/stroke/flashcard edit, no progress popup)
  useEffect(() => {
    const cfg = loadSupabaseCfg();
    if (!cfg.email || !cfg.anonKey) return;
    if (!silentSyncReadyRef.current) {
      silentSyncReadyRef.current = true;
      return;
    }
    if (silentSyncTimerRef.current) window.clearTimeout(silentSyncTimerRef.current);
    silentSyncTimerRef.current = window.setTimeout(() => {
      silentSyncTimerRef.current = null;
      syncWithYakaobangSupabase(cfg, {
        schemaVersion: 1,
        updatedAt: Date.now(),
        blocks,
        strokes,
        flashcards
      }).catch(() => {});
    }, 2000);
    return () => {
      if (silentSyncTimerRef.current) window.clearTimeout(silentSyncTimerRef.current);
    };
  }, [blocks, strokes, flashcards]);

  // LRU bounding
  useEffect(() => {
    if (!activeDoc) return;
    lruRef.current.evictOutside(`${activeDoc.id}::`, currentPage - 3, currentPage + 3);
    updateLruLabel();
  }, [activeDoc, currentPage, updateLruLabel]);

  // Global keyboard shortcuts + spring-loaded Alt eraser
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Alt" && springPrevToolRef.current === null && penTool !== "eraser") {
        springPrevToolRef.current = penTool;
        setPenTool("eraser");
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        if ((e.target as HTMLElement)?.tagName === "TEXTAREA" || (e.target as HTMLElement)?.tagName === "INPUT") return;
        e.preventDefault();
        undoRef.current.undo();
      } else if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
        if ((e.target as HTMLElement)?.tagName === "TEXTAREA" || (e.target as HTMLElement)?.tagName === "INPUT") return;
        e.preventDefault();
        undoRef.current.redo();
      } else if (e.key === "Escape") {
        setCmdOpen(false);
        setLightboxImg(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt" && springPrevToolRef.current !== null) {
        setPenTool(springPrevToolRef.current);
        springPrevToolRef.current = null;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [penTool]);

  const handleViewportScroll = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !activeDoc) return;
    const centerY = vp.scrollTop + vp.clientHeight * 0.35;
    let bestPage = currentPage;
    let bestDist = Infinity;
    for (let p = 1; p <= activeDoc.physicalPageCount; p++) {
      const el = document.getElementById(`or-page-${p}`);
      if (!el) continue;
      const dist = Math.abs(el.offsetTop - centerY);
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = p;
      }
    }
    if (bestPage !== currentPage) {
      setCurrentPage(bestPage);
      setPageInput(getLogicalPageLabel(bestPage, activeDoc.pageOffset));
    }
  }, [activeDoc, currentPage]);

  const addBlockWithUndo = useCallback((block: BlockRecord) => {
    undoRef.current.execute({
      id: makeId("cmd"),
      timestamp: Date.now(),
      label: block.kind,
      apply: () => {
        const active = { ...block, deletedAt: undefined, updatedAt: Date.now() };
        setBlocks((prev) => [...prev.filter((b) => b.id !== block.id), active].sort((a, b) => a.physicalPage - b.physicalPage || a.orderKey.localeCompare(b.orderKey)));
        saveBlockRecord(active).catch(() => {});
        enqueueDelta("block", active.id, "upsert", active as unknown as Record<string, unknown>);
        setDeltas(loadDeltaQueue());
      },
      revert: () => {
        setBlocks((prev) => prev.filter((b) => b.id !== block.id));
        saveBlockRecord({ ...block, deletedAt: Date.now(), updatedAt: Date.now() }).catch(() => {});
        enqueueDelta("block", block.id, "delete", { id: block.id, deletedAt: Date.now() });
        setDeltas(loadDeltaQueue());
      }
    });
  }, []);

  const handleAddStroke = useCallback((stroke: InkStroke) => {
    undoRef.current.execute({
      id: makeId("cmd"),
      timestamp: Date.now(),
      label: "add_stroke",
      apply: () => {
        const live = { ...stroke, deletedAt: undefined, updatedAt: Date.now() };
        setStrokes((prev) => [...prev.filter((s) => s.id !== stroke.id), live]);
        saveInkStroke(live).catch(() => {});
      },
      revert: () => {
        setStrokes((prev) => prev.filter((s) => s.id !== stroke.id));
        saveInkStroke({ ...stroke, deletedAt: Date.now(), updatedAt: Date.now() }).catch(() => {});
      }
    });
  }, []);

  const handleDeleteStroke = useCallback((stroke: InkStroke) => {
    undoRef.current.execute({
      id: makeId("cmd"),
      timestamp: Date.now(),
      label: "delete_stroke",
      apply: () => {
        setStrokes((prev) => prev.filter((s) => s.id !== stroke.id));
        saveInkStroke({ ...stroke, deletedAt: Date.now(), updatedAt: Date.now() }).catch(() => {});
      },
      revert: () => {
        const restored = { ...stroke, deletedAt: undefined, updatedAt: Date.now() };
        setStrokes((prev) => [...prev, restored]);
        saveInkStroke(restored).catch(() => {});
      }
    });
  }, []);

  const handleToggleTape = useCallback((stroke: InkStroke) => {
    const updated: InkStroke = { ...stroke, tapeRevealed: !stroke.tapeRevealed, updatedAt: Date.now() };
    setStrokes((prev) => prev.map((s) => (s.id === stroke.id ? updated : s)));
    saveInkStroke(updated).catch(() => {});
  }, []);

  const handleAddHighlightOrNote = useCallback(() => {
    if (!activeDoc) return;
    const sel = window.getSelection();
    const liveRaw = sel?.toString() ?? "";
    const snap = lastSelectionRef.current && Date.now() - lastSelectionRef.current.at < 30000
      ? lastSelectionRef.current
      : null;
    const rawSel = liveRaw.trim() ? liveRaw : (snap?.text ?? "");
    const cleaned = cleanExtractedText(rawSel) || noteDraft.trim();
    if (!cleaned) {
      flashStatus("请先输入笔记内容或选中文本");
      return;
    }

    // Read the EXACT page & bounding rectangles from live selection or the snapshot captured before button click
    let targetPage = snap?.page ?? currentPage;
    let computedRects: NormalizedRect[] = [];
    if (sel && sel.rangeCount > 0 && liveRaw.trim()) {
      const range = sel.getRangeAt(0);
      const startEl = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement) as HTMLElement | null;
      const pageShell = startEl?.closest(".or-page-shell") as HTMLElement | null;
      if (pageShell) {
        const parsedPage = Number(pageShell.dataset.page);
        if (Number.isFinite(parsedPage) && parsedPage >= 1) targetPage = parsedPage;
        const shellRect = pageShell.getBoundingClientRect();
        if (shellRect.width > 0 && shellRect.height > 0) {
          const list = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
          const source = list.length > 0 ? list : [range.getBoundingClientRect()].filter((r) => r.width > 1 && r.height > 1);
          const rawBoxes = source
            .map((r) => ({
              x: Math.max(0, Math.min(1, (r.left - shellRect.left) / shellRect.width)),
              y: Math.max(0, Math.min(1, (r.top - shellRect.top) / shellRect.height)),
              w: Math.max(0, Math.min(1, r.width / shellRect.width)),
              h: Math.max(0, Math.min(1, r.height / shellRect.height))
            }))
            .filter((r) => r.x < 1 && r.y < 1 && r.w > 0.002 && r.h > 0.002);

          rawBoxes.sort((a, b) => (Math.abs(a.y - b.y) > 0.008 ? a.y - b.y : a.x - b.x));
          const merged: NormalizedRect[] = [];
          for (const b of rawBoxes) {
            const prev = merged[merged.length - 1];
            if (prev && Math.abs(prev.y - b.y) <= 0.008 && b.x <= prev.x + prev.w + 0.025) {
              const right = Math.max(prev.x + prev.w, b.x + b.w);
              const bottom = Math.max(prev.y + prev.h, b.y + b.h);
              prev.y = Math.min(prev.y, b.y);
              prev.w = right - prev.x;
              prev.h = bottom - prev.y;
            } else {
              merged.push({ ...b });
            }
          }
          computedRects = merged;
        }
      }
    }

    if (computedRects.length === 0 && snap && snap.rects.length > 0) {
      computedRects = snap.rects;
      targetPage = snap.page;
    }

    // Only draw a placeholder bar for pure typed notes (never misplace a text highlight!)
    if (computedRects.length === 0 && !rawSel.trim()) {
      computedRects = [
        {
          x: 0.08,
          y: Math.min(0.84, 0.14 + (blocks.filter((b) => b.physicalPage === targetPage).length % 7) * 0.09),
          w: 0.84,
          h: 0.045
        }
      ];
    }

    const newBlock: BlockRecord = {
      schemaVersion: 1,
      id: makeId("blk"),
      docId: activeDoc.id,
      kind: rawSel.trim() ? "highlight" : "note",
      physicalPage: targetPage,
      logicalPageLabel: getLogicalPageLabel(targetPage, activeDoc.pageOffset),
      rects: computedRects,
      anchor: { exact: cleaned.slice(0, 120), prefix: "", suffix: "" },
      color: activeColor,
      text: cleaned,
      note: rawSel.trim() ? noteDraft.trim() : undefined,
      tags: [],
      backlinkIds: [],
      orderKey: String(Date.now()),
      audioRef: isRecording ? { offsetSec: recordingSec } : undefined,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    addBlockWithUndo(newBlock);
    setNoteDraft("");
    lastSelectionRef.current = null;
    if (liveRaw.trim()) {
      try { sel?.removeAllRanges(); } catch {}
    }
    setPulseBlockId(newBlock.id);
    window.setTimeout(() => setPulseBlockId((cur) => (cur === newBlock.id ? null : cur)), 1500);
    setRightOpen(true);
  }, [activeDoc, noteDraft, blocks, currentPage, activeColor, isRecording, recordingSec, addBlockWithUndo, flashStatus]);

  const handleDeleteBlock = useCallback((block: BlockRecord) => {
    undoRef.current.execute({
      id: makeId("cmd"),
      timestamp: Date.now(),
      label: "delete_block",
      apply: () => {
        setBlocks((prev) => prev.filter((b) => b.id !== block.id));
        saveBlockRecord({ ...block, deletedAt: Date.now(), updatedAt: Date.now() }).catch(() => {});
      },
      revert: () => {
        const restored = { ...block, deletedAt: undefined, updatedAt: Date.now() };
        setBlocks((prev) => [...prev, restored].sort((a, b) => a.physicalPage - b.physicalPage || a.orderKey.localeCompare(b.orderKey)));
        saveBlockRecord(restored).catch(() => {});
      }
    });
  }, []);

  const handleCreateFlashcard = useCallback(
    async (b: BlockRecord) => {
      if (!activeDoc) return;
      const card: FlashcardRecord = {
        schemaVersion: 1,
        id: makeId("fc"),
        docId: activeDoc.id,
        blockId: b.id,
        physicalPage: b.physicalPage,
        logicalPageLabel: b.logicalPageLabel,
        type: "qa",
        front: `【p.${b.physicalPage} · 回顾】${b.text.slice(0, 60)}${b.text.length > 60 ? "..." : ""}`,
        back: b.note || b.text,
        fsrs: createInitialFsrsState(),
        updatedAt: Date.now()
      };
      await saveFlashcard(card);
      setFlashcards((prev) => [card, ...prev]);
      setRightTab("fsrs");
      flashStatus("已生成 FSRS 闪卡并双向回链原文");
    },
    [activeDoc, flashStatus]
  );

  const handleCreateClozeCard = useCallback(
    async (b: BlockRecord) => {
      if (!activeDoc) return;
      const words = b.text.split(/\s+/);
      const clozeText = words.length >= 2
        ? `${words[0]} {{c1::${words.slice(1, Math.min(4, words.length)).join(" ")}}} ${words.slice(4).join(" ")}`.trim()
        : `{{c1::${b.text}}}`;
      const card: FlashcardRecord = {
        schemaVersion: 1,
        id: makeId("fc"),
        docId: activeDoc.id,
        blockId: b.id,
        physicalPage: b.physicalPage,
        logicalPageLabel: b.logicalPageLabel,
        type: "cloze",
        front: clozeText,
        back: b.note || b.text,
        fsrs: createInitialFsrsState(),
        updatedAt: Date.now()
      };
      await saveFlashcard(card);
      setFlashcards((prev) => [card, ...prev]);
      setRightTab("fsrs");
      flashStatus("已生成 Cloze 挖空卡");
    },
    [activeDoc, flashStatus]
  );

  const handleBatchHighlight = useCallback(
    async (keyword: string) => {
      if (!pdfDoc || !activeDoc) return;
      const hits = await searchPdfAllPages(pdfDoc, keyword, 60);
      if (hits.length === 0) {
        flashStatus(`未在全文中找到「${keyword}」`);
        return;
      }
      hits.forEach((h, i) => {
        const blk: BlockRecord = {
          schemaVersion: 1,
          id: `${makeId("bh")}_${i}`,
          docId: activeDoc.id,
          kind: "highlight",
          physicalPage: h.physicalPage,
          logicalPageLabel: getLogicalPageLabel(h.physicalPage, activeDoc.pageOffset),
          rects: [h.rect],
          anchor: { exact: keyword, prefix: "", suffix: "" },
          color: "yellow",
          text: h.snippet || keyword,
          tags: ["batch_search"],
          backlinkIds: [],
          orderKey: String(Date.now() + i),
          createdAt: Date.now(),
          updatedAt: Date.now()
        };
        addBlockWithUndo(blk);
      });
      setRightOpen(true);
      setRightTab("outline");
      flashStatus(`已在全文自动高亮 ${hits.length} 处「${keyword}」`);
    },
    [pdfDoc, activeDoc, addBlockWithUndo, flashStatus]
  );

  const handleRateFlashcard = useCallback(async (card: FlashcardRecord, rating: FsrsRating) => {
    const updated: FlashcardRecord = { ...card, fsrs: scheduleFsrs(card.fsrs, rating), updatedAt: Date.now() };
    await saveFlashcard(updated);
    setFlashcards((prev) => prev.map((c) => (c.id === card.id ? updated : c)).sort((a, b) => a.fsrs.due - b.fsrs.due));
  }, []);

  const handleDeleteFlashcard = useCallback(async (card: FlashcardRecord) => {
    const deleted: FlashcardRecord = { ...card, deletedAt: Date.now(), updatedAt: Date.now() };
    await saveFlashcard(deleted);
    setFlashcards((prev) => prev.filter((c) => c.id !== card.id));
    flashStatus("已删除闪卡");
  }, [flashStatus]);

  const handleMoveCanvasNode = useCallback(
    (block: BlockRecord, x: number, y: number) => {
      if (!activeDoc) return;
      const existing = canvasNodes.find((n) => n.blockId === block.id);
      const next: CanvasNode = existing
        ? { ...existing, x: Math.max(0, x), y: Math.max(0, y), updatedAt: Date.now() }
        : {
            schemaVersion: 1,
            id: makeId("cn"),
            docId: activeDoc.id,
            blockId: block.id,
            x: Math.max(0, x),
            y: Math.max(0, y),
            w: 144,
            h: 84,
            title: block.text.slice(0, 24),
            updatedAt: Date.now()
          };
      setCanvasNodes((prev) => [...prev.filter((n) => n.blockId !== block.id), next]);
      saveCanvasNode(next).catch(() => {});
    },
    [activeDoc, canvasNodes]
  );

  const handleReparentBlock = useCallback((childId: string, parentId: string | undefined) => {
    setBlocks((prev) => {
      const target = prev.find((b) => b.id === childId);
      if (!target || childId === parentId) return prev;
      const updated: BlockRecord = { ...target, parentId, updatedAt: Date.now() };
      saveBlockRecord(updated).catch(() => {});
      return prev.map((b) => (b.id === childId ? updated : b));
    });
    flashStatus(parentId ? "已合并为脑图子分支" : "已拆出为独立根节点");
  }, [flashStatus]);

  const handleCreateExcerpt = useCallback(
    (pageNumber: number, rect: NormalizedRect, imageDataUrl: string) => {
      if (!activeDoc) return;
      const newBlock: BlockRecord = {
        schemaVersion: 1,
        id: makeId("exc"),
        docId: activeDoc.id,
        kind: "excerpt_rect",
        physicalPage: pageNumber,
        logicalPageLabel: getLogicalPageLabel(pageNumber, activeDoc.pageOffset),
        rects: [rect],
        color: activeColor,
        text: `框选摘录（p.${pageNumber}）`,
        imageDataUrl: imageDataUrl || undefined,
        tags: ["excerpt"],
        backlinkIds: [],
        orderKey: String(Date.now()),
        audioRef: isRecording ? { offsetSec: recordingSec } : undefined,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      addBlockWithUndo(newBlock);
      setRightOpen(true);
      setRightTab("canvas");
      setPulseBlockId(newBlock.id);
      window.setTimeout(() => setPulseBlockId((cur) => (cur === newBlock.id ? null : cur)), 1500);
      flashStatus(`已摘录 p.${pageNumber} 区域卡片并投射至脑图`);
    },
    [activeDoc, activeColor, isRecording, recordingSec, addBlockWithUndo, flashStatus]
  );

  // Audio recording toggle with live mic level meter
  const toggleRecording = useCallback(async () => {
    if (isRecording) {
      mediaRecRef.current?.stop();
      setIsRecording(false);
      setMicLevel(0);
      if (audioRafRef.current) cancelAnimationFrame(audioRafRef.current);
      audioCtxRef.current?.close().catch(() => {});
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      audioChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(audioChunksRef.current, { type: rec.mimeType || "audio/webm" });
        const previewUrl = URL.createObjectURL(blob);
        setPendingAudio((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { blob, url: previewUrl };
        });
        flashStatus("录音已停止，请试听并选择保留或丢弃");
      };
      recStartRef.current = Date.now();
      setRecordingSec(0);
      rec.start();
      mediaRecRef.current = rec;
      setIsRecording(true);

      const actx = new AudioContext();
      audioCtxRef.current = actx;
      const src = actx.createMediaStreamSource(stream);
      const analyser = actx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const pump = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setMicLevel(Math.min(1, avg / 90));
        audioRafRef.current = requestAnimationFrame(pump);
      };
      pump();
    } catch {
      flashStatus("无法访问麦克风，请检查浏览器权限");
    }
  }, [isRecording, activeDoc, flashStatus]);

  const handleStarAudioMarker = useCallback(() => {
    if (!activeDoc) return;
    const marker: BlockRecord = {
      schemaVersion: 1,
      id: makeId("am"),
      docId: activeDoc.id,
      kind: "audio_marker",
      physicalPage: currentPage,
      logicalPageLabel: getLogicalPageLabel(currentPage, activeDoc.pageOffset),
      rects: [{ x: 0.05, y: 0.06, w: 0.08, h: 0.03 }],
      color: "pink",
      text: `★ 重点时间戳 ${formatClockSec(recordingSec)}（p.${currentPage}）`,
      tags: ["audio"],
      backlinkIds: [],
      orderKey: String(Date.now()),
      audioRef: { offsetSec: recordingSec },
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    addBlockWithUndo(marker);
    flashStatus(`已打重点星标：${formatClockSec(recordingSec)}`);
  }, [activeDoc, currentPage, recordingSec, addBlockWithUndo, flashStatus]);

  const handleJumpAudio = useCallback((offsetSec: number) => {
    if (!audioElRef.current) {
      flashStatus(`对应录音时间：${formatClockSec(offsetSec)}（当前无录音文件）`);
      return;
    }
    audioElRef.current.currentTime = offsetSec;
    audioElRef.current.play().catch(() => {});
    flashStatus(`已跳转录音至 ${formatClockSec(offsetSec)}`);
  }, [flashStatus]);

  const handleOpenLightbox = useCallback(() => {
    const el = document.querySelector(`#or-page-${currentPage} canvas`) as HTMLCanvasElement | null;
    if (!el) return;
    setLightboxImg(el.toDataURL("image/png"));
  }, [currentPage]);

  const handleOpenFileViaPicker = useCallback(async () => {
    const picker = (window as unknown as { showOpenFilePicker?: (opts: unknown) => Promise<FileSystemFileHandle[]> }).showOpenFilePicker;
    if (picker) {
      try {
        const [handle] = await picker({
          multiple: false,
          types: [{ description: "PDF Documents", accept: { "application/pdf": [".pdf"] } }]
        });
        activeFileHandleRef.current = handle;
        const f = await handle.getFile();
        await openPdfBytes(new Uint8Array(await f.arrayBuffer()), f.name, f.lastModified, true);
        flashStatus(`已原地打开：${f.name}`);
        return;
      } catch {
        return;
      }
    }
    fileInputRef.current?.click();
  }, [openPdfBytes, flashStatus]);

  const handleOffsetChange = useCallback(
    async (delta: number) => {
      if (!activeDoc) return;
      const nextDoc: DocumentRecord = {
        ...activeDoc,
        pageOffset: { ...activeDoc.pageOffset, source: "manual", manualOffset: delta, updatedAt: Date.now() },
        updatedAt: Date.now()
      };
      setActiveDoc(nextDoc);
      setPageInput(getLogicalPageLabel(currentPage, nextDoc.pageOffset));
      await saveDocumentRecord(nextDoc);
      setBlocks((prev) => prev.map((b) => ({ ...b, logicalPageLabel: getLogicalPageLabel(b.physicalPage, nextDoc.pageOffset) })));
    },
    [activeDoc, currentPage]
  );

  const filteredBlocks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return blocks.filter((b) => {
      if (blockColorFilter !== "all" && b.color !== blockColorFilter) return false;
      if (!q) return true;
      return (b.text + " " + (b.note ?? "")).toLowerCase().includes(q);
    });
  }, [blocks, searchQuery, blockColorFilter]);

  const dueCardCount = useMemo(() => flashcards.filter((c) => c.fsrs.due <= Date.now()).length, [flashcards]);

  void undoVersion;

  return (
    <div className="or-app">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: "none" }}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          activeFileHandleRef.current = null;
          await openPdfBytes(new Uint8Array(await f.arrayBuffer()), f.name, f.lastModified, true);
          flashStatus(`已加载：${f.name}`);
          e.target.value = "";
        }}
      />

      {/* Topbar */}
      <header className="or-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            className="or-btn"
            onClick={() => {
              if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: "YKB_CLOSE_READER" }, "*");
              } else {
                window.location.href = "../index.html";
              }
            }}
          >
            ← {t(locale, "backToYkb")}
          </button>
          <button className="or-btn or-btn-touch" onClick={() => setLeftOpen((v) => !v)}>{t(locale, "library")}</button>
          <button className="or-btn or-btn-primary or-btn-touch" onClick={handleOpenFileViaPicker}>{t(locale, "openPdf")}</button>
          <button className={`or-btn ${showInkBar ? "or-btn-primary" : ""}`} onClick={() => setShowInkBar((v) => !v)}>✎ 笔刷栏</button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button className="or-btn" disabled={jumpIdx <= 0} onClick={() => {
            const target = jumpStack[jumpIdx - 1];
            if (target) { setJumpIdx(jumpIdx - 1); scrollToPage(target.physicalPage, false); }
          }}>◀</button>
          <button className="or-btn" disabled={jumpIdx >= jumpStack.length - 1} onClick={() => {
            const target = jumpStack[jumpIdx + 1];
            if (target) { setJumpIdx(jumpIdx + 1); scrollToPage(target.physicalPage, false); }
          }}>▶</button>

          <form onSubmit={(e) => {
            e.preventDefault();
            if (!activeDoc) return;
            const p = resolvePhysicalPageInput(pageInput, activeDoc.pageOffset, activeDoc.physicalPageCount);
            if (p) scrollToPage(p);
          }} style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <input value={pageInput} onChange={(e) => setPageInput(e.target.value)} className="tabular-nums" style={{ width: 44, height: 28, borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", textAlign: "center", fontSize: 12 }} />
            <span className="tabular-nums" style={{ fontSize: 11, color: "var(--text-secondary)" }}>/ {activeDoc?.physicalPageCount ?? 0}</span>
          </form>

          <span className="tabular-nums" title="防挂机真实学习计时（3分钟无操作自动暂停）" style={{ fontSize: 11, color: isIdle ? "#d97706" : "var(--success)", fontWeight: 700 }}>
            {isIdle ? "⏸" : "●"} {formatClockSec(studySec)}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button className="or-btn" disabled={!undoRef.current.canUndo} onClick={() => undoRef.current.undo()}>↶</button>
          <button className="or-btn" disabled={!undoRef.current.canRedo} onClick={() => undoRef.current.redo()}>↷</button>
          <button className="or-btn" onClick={handleOpenLightbox} title="细节看图灯箱与标尺">🔍 灯箱</button>
          <button className={`or-btn ${toolsOpen ? "or-btn-primary" : ""}`} onClick={() => setToolsOpen((v) => !v)}>🧰 工具</button>
          <button className={`or-btn ${smartDark ? "or-btn-primary" : ""}`} onClick={() => setSmartDark((v) => !v)}>☾</button>
          <select value={theme} onChange={(e) => setTheme(e.target.value as ThemeId)} style={{ height: 30, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", fontSize: 11, padding: "0 4px" }}>
            <option value="light">{t(locale, "themeLight")}</option>
            <option value="sepia">{t(locale, "themeSepia")}</option>
            <option value="soft-dark">{t(locale, "themeSoftDark")}</option>
            <option value="oled-dark">{t(locale, "themeOled")}</option>
          </select>
          <button className="or-btn" onClick={() => setLocale((l) => (l === "zh" ? "en" : "zh"))}>{locale === "zh" ? "EN" : "中"}</button>
          <button className="or-btn or-btn-touch" onClick={() => setRightOpen((v) => !v)}>协作 ({blocks.length})</button>
        </div>
      </header>

      {/* Low-latency Ink, Stylus & Audio Toolbar */}
      {showInkBar && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 6,
            padding: "6px 10px",
            background: "var(--surface-panel)",
            borderBottom: "1px solid var(--border-subtle)",
            fontSize: 11,
            flexShrink: 0
          }}
        >
          {([
            ["select", "✋ 选择"],
            ["excerpt", "✂ 框选摘录"],
            ["pen", "✒ 钢笔"],
            ["ballpoint", "🖊 圆珠"],
            ["highlighter", "🖍 荧光"],
            ["dashed", "┄ 虚线"],
            ["tape", "🩹 胶带"],
            ["laser", "🔴 激光笔"],
            ["eraser", "🧹 橡皮"]
          ] as Array<[PenToolType, string]>).map(([tk, lbl]) => (
            <button key={tk} className={`or-btn ${penTool === tk ? "or-btn-primary" : ""}`} onClick={() => setPenTool(tk)}>
              {lbl}
            </button>
          ))}

          {penTool === "eraser" && (
            <select value={eraserMode} onChange={(e) => setEraserMode(e.target.value as EraserMode)} style={{ height: 28, borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", fontSize: 11 }}>
              <option value="stroke">整笔擦除</option>
              <option value="highlighter_only">仅擦荧光笔</option>
              <option value="last_stroke">擦最后一笔</option>
            </select>
          )}

          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
            {HIGHLIGHT_COLORS.map((c) => (
              <button key={c.key} onClick={() => { setInkColor(c.ink); setActiveColor(c.key); }} style={{ width: 18, height: 18, borderRadius: "50%", background: c.ink, border: inkColor === c.ink ? "2px solid var(--text-primary)" : "1px solid transparent", cursor: "pointer" }} />
            ))}
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 3, color: "var(--text-secondary)" }}>
            粗细 <input type="range" min={1} max={10} value={penSize} onChange={(e) => setPenSize(Number(e.target.value))} style={{ width: 52 }} />
          </label>
          <label title="第三方笔自定义压感曲线 gamma" style={{ display: "flex", alignItems: "center", gap: 3, color: "var(--text-secondary)" }}>
            压感 <input type="range" min={0.5} max={1.8} step={0.1} value={pressureGamma} onChange={(e) => setPressureGamma(Number(e.target.value))} style={{ width: 48 }} />
          </label>
          <button className={`or-btn ${inkVisible ? "" : "or-btn-primary"}`} onClick={() => setInkVisible((v) => !v)}>{inkVisible ? "👁 墨迹" : "🙈 隐藏"}</button>
          <button className={`or-btn ${palmGuard ? "or-btn-primary" : ""}`} onClick={() => setPalmGuard((v) => !v)}>🛡 防误触</button>
          <button className={`or-btn ${cropEnabled ? "or-btn-primary" : ""}`} onClick={() => setCropEnabled((v) => !v)}>✂ 白边裁切</button>
          <button className={`or-btn ${virtualMargin ? "or-btn-primary" : ""}`} onClick={() => setVirtualMargin((v) => !v)}>📄 留白</button>
          <button
            className={`or-btn ${lockHorizontal ? "or-btn-primary" : ""}`}
            onClick={() => setLockHorizontal((v) => !v)}
            title="点击切换：固定居中（仅上下滚动） / 自由移动（可上下左右拖动平移）。按住 Ctrl+滚轮 可缩放画面"
          >
            {lockHorizontal ? "🔒 固定居中" : "✋ 自由移动"}
          </button>

          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
            <button className={`or-btn ${isRecording ? "or-btn-primary" : ""}`} onClick={toggleRecording} style={isRecording ? { background: "var(--danger)", borderColor: "var(--danger)" } : undefined}>
              {isRecording ? `⏹ 停止 ${formatClockSec(recordingSec)}` : "🎙 录音"}
            </button>
            {isRecording && (
              <>
                <span style={{ width: 32, height: 8, borderRadius: 99, background: "var(--border-subtle)", overflow: "hidden", display: "inline-block" }}>
                  <span style={{ display: "block", height: "100%", width: `${Math.round(micLevel * 100)}%`, background: "var(--success)", transition: "width 80ms" }} />
                </span>
                <button className="or-btn" onClick={handleStarAudioMarker}>★ 星标</button>
              </>
            )}
            {pendingAudio && !isRecording && (
              <div style={{ display: "flex", alignItems: "center", gap: 4, background: "var(--accent-soft)", padding: "2px 6px", borderRadius: 8, border: "1px solid var(--accent-brand)" }}>
                <audio src={pendingAudio.url} controls style={{ height: 24, maxWidth: 140 }} />
                <button
                  className="or-btn or-btn-primary"
                  style={{ height: 24, padding: "0 8px", fontSize: 11 }}
                  onClick={async () => {
                    const p = pendingAudio;
                    setPendingAudio(null);
                    if (activeDoc) await saveAudioBlob(activeDoc.id, p.blob);
                    setAudioUrl((old) => {
                      if (old) URL.revokeObjectURL(old);
                      return p.url;
                    });
                    flashStatus("已保留录音并绑定当前文档");
                  }}
                >
                  ✓ 保留
                </button>
                <button
                  className="or-btn"
                  style={{ height: 24, padding: "0 8px", fontSize: 11, color: "var(--danger)" }}
                  onClick={() => {
                    URL.revokeObjectURL(pendingAudio.url);
                    setPendingAudio(null);
                    flashStatus("已丢弃本次录音");
                  }}
                >
                  丢弃
                </button>
              </div>
            )}
            {audioUrl && !isRecording && !pendingAudio && (
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <audio ref={audioElRef} src={audioUrl} controls style={{ height: 26, maxWidth: 165 }} />
                <button
                  className="or-btn"
                  style={{ height: 24, padding: "0 6px", fontSize: 11, color: "var(--danger)" }}
                  title="删除已保存的录音"
                  onClick={async () => {
                    if (!window.confirm("确定删除当前文档已保存的录音吗？")) return;
                    if (activeDoc) await deleteAudioBlob(activeDoc.id);
                    setAudioUrl((old) => {
                      if (old) URL.revokeObjectURL(old);
                      return null;
                    });
                    flashStatus("已删除录音");
                  }}
                >
                  🗑
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {externalUpdated && (
        <div style={{ background: "var(--accent-soft)", color: "var(--text-primary)", borderBottom: "1px solid var(--border-subtle)", padding: "6px 12px", display: "flex", justifyContent: "space-between", fontSize: 12 }}>
          <span>{t(locale, "externalModified")}</span>
          <button className="or-btn or-btn-primary" onClick={() => setExternalUpdated(false)}>{t(locale, "reload")}</button>
        </div>
      )}

      {/* Main 3-column workspace */}
      <div className="or-main">
        {leftOpen && (
          <aside className="or-drawer or-drawer-left" style={{ width: 240 }}>
            <div style={{ display: "flex", gap: 4, padding: 6, borderBottom: "1px solid var(--border-subtle)" }}>
              <button className={`or-btn ${leftTab === "docs" ? "or-btn-primary" : ""}`} style={{ flex: 1, fontSize: 11 }} onClick={() => setLeftTab("docs")}>📚 文档</button>
              <button className={`or-btn ${leftTab === "toc" ? "or-btn-primary" : ""}`} style={{ flex: 1, fontSize: 11 }} onClick={() => setLeftTab("toc")}>📑 目录 ({tocItems.length})</button>
            </div>
            <div style={{ padding: "4px 10px", fontSize: 10, color: "var(--text-secondary)", textAlign: "right" }}>LRU {lruMb}MB</div>
            {leftTab === "docs" ? (
              <div style={{ flex: 1, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                {docs.map((d) => (
                  <div key={d.id} style={{ display: "flex", alignItems: "center", gap: 4, padding: 7, borderRadius: 10, border: `1px solid ${activeDoc?.id === d.id ? "var(--accent-brand)" : "var(--border-subtle)"}`, background: activeDoc?.id === d.id ? "var(--accent-soft)" : "var(--surface-elevated)" }}>
                    <button onClick={async () => {
                      const cached = await loadLocalBlob(d.id);
                      if (cached) await openPdfBytes(cached, d.fileName, d.lastMtimeMs, false);
                      else flashStatus("本地未缓存原件，请重新打开该 PDF 文件");
                    }} style={{ flex: 1, minWidth: 0, textAlign: "left", border: "none", background: "transparent", color: "var(--text-primary)", cursor: "pointer", padding: 2 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.fileName}</div>
                      <div className="tabular-nums" style={{ fontSize: 10, color: "var(--text-secondary)", marginTop: 2 }}>{d.physicalPageCount}p · SHA {d.fingerprint.slice(0, 8)}</div>
                    </button>
                    <button
                      title="仅从列表移除（不删除原文件）"
                      onClick={async (e) => {
                        e.stopPropagation();
                        await deleteDocumentFromLibrary(d.id);
                        const remain = await loadAllDocuments();
                        setDocs(remain);
                        if (activeDoc?.id === d.id) {
                          setPdfDoc((old) => { old?.destroy().catch(() => {}); return null; });
                          setActiveDoc(null);
                          setBlocks([]);
                          setStrokes([]);
                          setFlashcards([]);
                        }
                        flashStatus("已从文档库移除（原文件未删除）");
                      }}
                      style={{ border: "none", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: 12, padding: "2px 4px", flexShrink: 0 }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ flex: 1, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", gap: 4 }}>
                  <input value={tocDraftTitle} onChange={(e) => setTocDraftTitle(e.target.value)} placeholder={`添加 p.${currentPage} 目录项...`} style={{ flex: 1, height: 26, borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", padding: "0 6px", fontSize: 11 }} />
                  <button className="or-btn or-btn-primary" style={{ height: 26, fontSize: 10 }} onClick={() => {
                    if (!activeDoc || !tocDraftTitle.trim()) return;
                    const next = [...tocItems, { id: makeId("toc"), title: tocDraftTitle.trim(), physicalPage: currentPage }].sort((a, b) => a.physicalPage - b.physicalPage);
                    setTocItems(next);
                    localStorage.setItem(`or_toc_${activeDoc.id}`, JSON.stringify(next));
                    setTocDraftTitle("");
                  }}>+</button>
                </div>
                {tocItems.length === 0 ? (
                  <div style={{ fontSize: 11, color: "var(--text-secondary)", textAlign: "center", padding: 12 }}>无原生目录，可手动添加</div>
                ) : tocItems.map((it) => (
                  <div key={it.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "5px 8px", borderRadius: 7, background: "var(--surface-elevated)", border: "1px solid var(--border-subtle)", fontSize: 11 }}>
                    <button onClick={() => scrollToPage(it.physicalPage)} style={{ border: "none", background: "transparent", color: "var(--text-primary)", textAlign: "left", cursor: "pointer", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {it.title}
                    </button>
                    <span className="tabular-nums" style={{ fontSize: 10, color: "var(--text-secondary)", marginRight: 4 }}>p.{it.physicalPage}</span>
                    <button onClick={() => {
                      if (!activeDoc) return;
                      const next = tocItems.filter((x) => x.id !== it.id);
                      setTocItems(next);
                      localStorage.setItem(`or_toc_${activeDoc.id}`, JSON.stringify(next));
                    }} style={{ border: "none", background: "transparent", color: "var(--danger)", cursor: "pointer", fontSize: 10 }}>✕</button>
                  </div>
                ))}
              </div>
            )}
            <div style={{ padding: 8, borderTop: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--text-secondary)" }}>
                <span>{t(locale, "pageOffset")}</span>
                <input type="number" value={activeDoc?.pageOffset.manualOffset ?? 0} onChange={(e) => handleOffsetChange(Number(e.target.value) || 0)} style={{ width: 46, textAlign: "center", borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)" }} />
              </label>
              <div style={{ display: "flex", gap: 6 }} title="也支持按住 Ctrl + 鼠标滚轮无级缩放">
                <button className="or-btn" style={{ flex: 1 }} onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}>－</button>
                <span className="tabular-nums" style={{ fontSize: 11, display: "flex", alignItems: "center" }}>{Math.round(zoom * 100)}%</span>
                <button className="or-btn" style={{ flex: 1 }} onClick={() => setZoom((z) => Math.min(3.5, Number((z + 0.15).toFixed(2))))}>＋</button>
              </div>
            </div>
          </aside>
        )}

        <main
          ref={viewportRef}
          className="or-viewport"
          style={{
            overflowX: lockHorizontal ? "hidden" : "auto",
            display: "flex",
            flexDirection: "column",
            alignItems: "stretch",
            cursor:
              penTool === "laser"
                ? "none"
                : !lockHorizontal && penTool === "select"
                  ? isPanning
                    ? "grabbing"
                    : "grab"
                  : undefined
          }}
          onScroll={handleViewportScroll}
          onPointerDown={(e) => {
            if (lockHorizontal) return;
            const isMiddle = e.button === 1;
            const targetEl = e.target as HTMLElement | null;
            const onSelectableText = Boolean(targetEl?.closest(".or-text-layer span"));
            const isPrimarySelect = e.button === 0 && penTool === "select" && !onSelectableText;
            if (!isMiddle && !isPrimarySelect) return;
            const vp = viewportRef.current;
            if (!vp) return;
            panDragRef.current = {
              active: true,
              started: false,
              startX: e.clientX,
              startY: e.clientY,
              startLeft: vp.scrollLeft,
              startTop: vp.scrollTop
            };
          }}
          onPointerMove={(e) => {
            if (penTool === "laser") setLaserPos({ x: e.clientX, y: e.clientY });
            const st = panDragRef.current;
            if (!st.active) return;
            const dx = e.clientX - st.startX;
            const dy = e.clientY - st.startY;
            if (!st.started && Math.hypot(dx, dy) > 3) {
              st.started = true;
              setIsPanning(true);
            }
            if (st.started && viewportRef.current) {
              e.preventDefault();
              viewportRef.current.scrollLeft = st.startLeft - dx;
              viewportRef.current.scrollTop = st.startTop - dy;
            }
          }}
          onPointerUp={() => {
            if (panDragRef.current.active) {
              panDragRef.current.active = false;
              panDragRef.current.started = false;
              setIsPanning(false);
            }
          }}
          onPointerCancel={() => {
            if (panDragRef.current.active) {
              panDragRef.current.active = false;
              panDragRef.current.started = false;
              setIsPanning(false);
            }
          }}
          onPointerLeave={() => {
            setLaserPos(null);
            if (panDragRef.current.active) {
              panDragRef.current.active = false;
              panDragRef.current.started = false;
              setIsPanning(false);
            }
          }}
        >
          {pdfDoc && activeDoc ? (() => {
            const annotatedPages = new Set([
              ...blocks.map((b) => b.physicalPage),
              ...strokes.map((s) => s.physicalPage)
            ]);
            const pagesToShow = collapseMode && annotatedPages.size > 0
              ? Array.from(annotatedPages).sort((a, b) => a - b)
              : Array.from({ length: activeDoc.physicalPageCount }, (_, idx) => idx + 1);

            if (splitMode) {
              const secondaryPage = Math.max(1, Math.min(activeDoc.physicalPageCount, currentPage + syncOffset));
              return (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, alignItems: "start" }}>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-secondary)", marginBottom: 6, textAlign: "center" }}>
                      主视角 · p.{currentPage}
                    </div>
                    <PdfPageView
                      key={`${activeDoc.id}_split_l_${currentPage}`}
                      pdfDoc={pdfDoc}
                      docId={activeDoc.id}
                      pageNumber={currentPage}
                      zoom={Math.min(1.1, zoom)}
                      smartDark={smartDark}
                      theme={theme}
                      cropInsetX={cropEnabled ? 0.06 : 0}
                      cropInsetY={cropEnabled ? 0.04 : 0}
                      virtualMargin={virtualMargin}
                      lru={lruRef.current}
                      isNearViewport={true}
                      blocks={blocks.filter((b) => b.physicalPage === currentPage)}
                      strokes={strokes.filter((s) => s.physicalPage === currentPage)}
                      inkVisible={inkVisible}
                      tool={penTool}
                      eraserMode={eraserMode}
                      inkColor={inkColor}
                      penSize={penSize}
                      pressureGamma={pressureGamma}
                      palmGuard={palmGuard}
                      currentAudioOffsetSec={isRecording ? recordingSec : null}
                      pulseBlockId={pulseBlockId}
                      onSelectBlock={(bid) => { setPulseBlockId(bid); setRightOpen(true); }}
                      onAddStroke={handleAddStroke}
                      onDeleteStroke={handleDeleteStroke}
                      onToggleTape={handleToggleTape}
                      onJumpAudio={handleJumpAudio}
                      onCreateExcerpt={handleCreateExcerpt}
                      onUpdateLruLabel={updateLruLabel}
                    />
                  </div>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: "var(--accent-brand)", marginBottom: 6, textAlign: "center" }}>
                      同步对照 · p.{secondaryPage}（偏移 {syncOffset >= 0 ? `+${syncOffset}` : syncOffset}）
                    </div>
                    <PdfPageView
                      key={`${activeDoc.id}_split_r_${secondaryPage}`}
                      pdfDoc={pdfDoc}
                      docId={activeDoc.id}
                      pageNumber={secondaryPage}
                      zoom={Math.min(1.1, zoom)}
                      smartDark={smartDark}
                      theme={theme}
                      cropInsetX={cropEnabled ? 0.06 : 0}
                      cropInsetY={cropEnabled ? 0.04 : 0}
                      virtualMargin={virtualMargin}
                      lru={lruRef.current}
                      isNearViewport={true}
                      blocks={blocks.filter((b) => b.physicalPage === secondaryPage)}
                      strokes={strokes.filter((s) => s.physicalPage === secondaryPage)}
                      inkVisible={inkVisible}
                      tool={penTool}
                      eraserMode={eraserMode}
                      inkColor={inkColor}
                      penSize={penSize}
                      pressureGamma={pressureGamma}
                      palmGuard={palmGuard}
                      currentAudioOffsetSec={isRecording ? recordingSec : null}
                      pulseBlockId={pulseBlockId}
                      onSelectBlock={(bid) => { setPulseBlockId(bid); setRightOpen(true); }}
                      onAddStroke={handleAddStroke}
                      onDeleteStroke={handleDeleteStroke}
                      onToggleTape={handleToggleTape}
                      onJumpAudio={handleJumpAudio}
                      onCreateExcerpt={handleCreateExcerpt}
                      onUpdateLruLabel={updateLruLabel}
                    />
                  </div>
                </div>
              );
            }

            return pagesToShow.map((p) => (
              <PdfPageView
                key={`${activeDoc.id}_${p}`}
                pdfDoc={pdfDoc}
                docId={activeDoc.id}
                pageNumber={p}
                zoom={zoom}
                smartDark={smartDark}
                theme={theme}
                cropInsetX={cropEnabled ? 0.06 : 0}
                cropInsetY={cropEnabled ? 0.04 : 0}
                virtualMargin={virtualMargin}
                lru={lruRef.current}
                isNearViewport={collapseMode || Math.abs(p - currentPage) <= 2}
                blocks={blocks.filter((b) => b.physicalPage === p)}
                strokes={strokes.filter((s) => s.physicalPage === p)}
                inkVisible={inkVisible}
                tool={penTool}
                eraserMode={eraserMode}
                inkColor={inkColor}
                penSize={penSize}
                pressureGamma={pressureGamma}
                palmGuard={palmGuard}
                currentAudioOffsetSec={isRecording ? recordingSec : null}
                pulseBlockId={pulseBlockId}
                onSelectBlock={(bid) => {
                  setPulseBlockId(bid);
                  setRightOpen(true);
                  window.setTimeout(() => setPulseBlockId((cur) => (cur === bid ? null : cur)), 1500);
                }}
                onAddStroke={handleAddStroke}
                onDeleteStroke={handleDeleteStroke}
                onToggleTape={handleToggleTape}
                onJumpAudio={handleJumpAudio}
                onCreateExcerpt={handleCreateExcerpt}
                onUpdateLruLabel={updateLruLabel}
              />
            ));
          })() : bootError ? (
            <div style={{ textAlign: "center", padding: 36, maxWidth: 420, margin: "40px auto", background: "var(--surface-panel)", borderRadius: 12, border: "1px solid var(--border-subtle)" }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: "var(--danger)", marginBottom: 8 }}>PDF 加载失败</div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 16, wordBreak: "break-word" }}>{bootError}</div>
              <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                <button className="or-btn or-btn-primary" onClick={() => { runBootstrap(() => true).catch((e) => setBootError(String(e?.message || e))); }}>重试加载</button>
                <button className="or-btn" onClick={() => fileInputRef.current?.click()}>打开其他 PDF</button>
              </div>
            </div>
          ) : (
            <div style={{ textAlign: "center", padding: 48, color: "var(--text-secondary)", fontSize: 13 }}>正在加载 OmniRead...</div>
          )}
        </main>

        {rightOpen && (
          <aside className="or-drawer or-drawer-right" style={{ width: 330 }}>
            <div style={{ display: "flex", borderBottom: "1px solid var(--border-subtle)", padding: 6, gap: 4 }}>
              <button className={`or-btn ${rightTab === "outline" ? "or-btn-primary" : ""}`} style={{ flex: 1 }} onClick={() => setRightTab("outline")}>📝 大纲 ({blocks.length})</button>
              <button className={`or-btn ${rightTab === "canvas" ? "or-btn-primary" : ""}`} style={{ flex: 1 }} onClick={() => setRightTab("canvas")}>🕸 画布</button>
              <button className={`or-btn ${rightTab === "fsrs" ? "or-btn-primary" : ""}`} style={{ flex: 1 }} onClick={() => setRightTab("fsrs")}>🧠 闪卡 ({dueCardCount})</button>
            </div>

            {rightTab === "outline" && (
              <>
                <div style={{ padding: 8, borderBottom: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={t(locale, "searchPlaceholder")} style={{ flex: 1, height: 28, borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", padding: "0 8px", fontSize: 11 }} />
                    <button className="or-btn" onClick={() => activeDoc && downloadTextFile(`${activeDoc.fileName}.md`, buildSidecarMarkdown(activeDoc, blocks), "text/markdown")}>MD</button>
                    <button className="or-btn" onClick={() => activeDoc && exportSidecarJson(activeDoc, blocks)}>JSON</button>
                  </div>
                  <div style={{ display: "flex", gap: 5, alignItems: "center", fontSize: 10 }}>
                    <button onClick={() => setBlockColorFilter("all")} className={`or-btn ${blockColorFilter === "all" ? "or-btn-primary" : ""}`} style={{ height: 20, padding: "0 6px", fontSize: 10 }}>全部</button>
                    {HIGHLIGHT_COLORS.map((c) => (
                      <button key={c.key} title={`按 ${c.key} 筛选`} onClick={() => setBlockColorFilter(c.key)} style={{ width: 16, height: 16, borderRadius: "50%", background: c.ink, border: blockColorFilter === c.key ? "2px solid var(--text-primary)" : "1px solid transparent", cursor: "pointer" }} />
                    ))}
                  </div>
                </div>
                <div style={{ flex: 1, overflowY: "auto", padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                  {filteredBlocks.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--text-secondary)", textAlign: "center", padding: "24px 12px" }}>{t(locale, "emptyBlocks")}</div>
                  ) : (
                    filteredBlocks.map((b) => (
                      <div key={b.id} className={pulseBlockId === b.id ? "or-pulse" : ""} style={{ padding: 9, borderRadius: 10, border: `1px solid ${pulseBlockId === b.id ? "var(--accent-brand)" : "var(--border-subtle)"}`, background: "var(--surface-elevated)", display: "flex", flexDirection: "column", gap: 6 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                          <button onClick={() => scrollToPage(b.physicalPage, true, b.id)} className="tabular-nums" style={{ border: "none", background: "var(--accent-soft)", color: "var(--accent-brand)", borderRadius: 6, padding: "2px 6px", fontWeight: 700, fontSize: 10, cursor: "pointer" }}>
                            p.{b.physicalPage} · Book {b.logicalPageLabel} ↗
                          </button>
                          <div style={{ display: "flex", gap: 4 }}>
                            {b.audioRef && (
                              <button onClick={() => handleJumpAudio(b.audioRef!.offsetSec)} style={{ border: "none", background: "transparent", color: "var(--accent-brand)", fontSize: 10, cursor: "pointer" }}>
                                🎧 {formatClockSec(b.audioRef.offsetSec)}
                              </button>
                            )}
                            {b.imageDataUrl && (
                              <button onClick={() => setOcclusionBlock(b)} style={{ border: "1px solid var(--border-subtle)", background: "var(--surface-panel)", color: "var(--accent-brand)", borderRadius: 5, fontSize: 10, padding: "1px 5px", cursor: "pointer" }}>遮挡</button>
                            )}
                            <button onClick={() => handleCreateClozeCard(b)} style={{ border: "1px solid var(--border-subtle)", background: "var(--surface-panel)", color: "var(--text-primary)", borderRadius: 5, fontSize: 10, padding: "1px 5px", cursor: "pointer" }}>挖空</button>
                            <button onClick={() => handleCreateFlashcard(b)} style={{ border: "1px solid var(--border-subtle)", background: "var(--surface-panel)", color: "var(--text-primary)", borderRadius: 5, fontSize: 10, padding: "1px 5px", cursor: "pointer" }}>制卡</button>
                            <button onClick={() => handleDeleteBlock(b)} style={{ border: "none", background: "transparent", color: "var(--danger)", cursor: "pointer", fontSize: 11 }}>✕</button>
                          </div>
                        </div>
                        <div style={{ fontSize: 12, lineHeight: 1.45, borderLeft: `3px solid ${colorCss(b.color)}`, paddingLeft: 8 }}>{b.text}</div>
                        {b.imageDataUrl && (
                          <img src={b.imageDataUrl} alt="excerpt" style={{ width: "100%", maxHeight: 120, objectFit: "contain", borderRadius: 6, border: "1px solid var(--border-subtle)", background: "#fff" }} />
                        )}
                        {b.note && <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>{b.note}</div>}
                      </div>
                    ))
                  )}
                </div>
                <div style={{ padding: 10, borderTop: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: 6 }}>
                  <textarea rows={2} value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} placeholder={t(locale, "addNotePlaceholder")} style={{ width: "100%", borderRadius: 8, border: "1px solid var(--border-subtle)", background: "var(--surface-elevated)", color: "var(--text-primary)", padding: 8, fontSize: 12, resize: "none" }} />
                  <button
                    className="or-btn or-btn-primary or-btn-touch"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleAddHighlightOrNote}
                  >
                    {t(locale, "newPageNote")} / {t(locale, "addHighlight")}
                  </button>
                </div>
              </>
            )}

            {rightTab === "canvas" && (
              <CanvasView
                blocks={blocks}
                nodes={canvasNodes}
                onMoveNode={handleMoveCanvasNode}
                onReparentBlock={handleReparentBlock}
                onJumpToBlock={(b) => scrollToPage(b.physicalPage, true, b.id)}
              />
            )}

            {rightTab === "fsrs" && (
              <FsrsView
                cards={flashcards}
                onRateCard={handleRateFlashcard}
                onJumpToCard={(c) => scrollToPage(c.physicalPage, true, c.blockId)}
                onDeleteCard={handleDeleteFlashcard}
              />
            )}
          </aside>
        )}
      </div>

      {toolsOpen && (
        <ToolsDrawer
          splitMode={splitMode}
          syncOffset={syncOffset}
          collapseMode={collapseMode}
          workspaces={workspaces}
          inbox={inbox}
          deltas={deltas}
          onToggleSplit={() => setSplitMode((v) => !v)}
          onChangeSyncOffset={(d) => setSyncOffset(d)}
          onToggleCollapse={() => setCollapseMode((v) => !v)}
          onSaveWorkspace={(name) => {
            if (!activeDoc) return;
            const ws: SavedWorkspace = {
              id: makeId("ws"),
              name,
              docId: activeDoc.id,
              docName: activeDoc.fileName,
              physicalPage: currentPage,
              zoom,
              splitMode,
              syncOffset,
              collapseMode,
              updatedAt: Date.now()
            };
            const next = [ws, ...workspaces];
            setWorkspaces(next);
            saveWorkspaces(next);
            flashStatus(`已保存工作区：${name}`);
          }}
          onRestoreWorkspace={async (ws) => {
            const cached = await loadLocalBlob(ws.docId);
            if (cached && activeDoc?.id !== ws.docId) {
              await openPdfBytes(cached, ws.docName, ws.updatedAt, false);
            }
            setZoom(ws.zoom);
            setSplitMode(ws.splitMode);
            setSyncOffset(ws.syncOffset);
            setCollapseMode(ws.collapseMode);
            scrollToPage(ws.physicalPage, true);
            flashStatus(`已恢复工作区：${ws.name}`);
          }}
          onAddInbox={(text) => {
            const item: QuickCaptureItem = { id: makeId("inb"), text, createdAt: Date.now() };
            const next = [item, ...inbox];
            setInbox(next);
            saveQuickInbox(next);
          }}
          onConvertInboxToNote={(item) => {
            if (!activeDoc) return;
            const block: BlockRecord = {
              schemaVersion: 1,
              id: makeId("blk"),
              docId: activeDoc.id,
              kind: "note",
              physicalPage: currentPage,
              logicalPageLabel: getLogicalPageLabel(currentPage, activeDoc.pageOffset),
              rects: [{ x: 0.08, y: 0.14, w: 0.84, h: 0.045 }],
              color: "blue",
              text: item.text,
              tags: ["inbox"],
              backlinkIds: [],
              orderKey: String(Date.now()),
              createdAt: Date.now(),
              updatedAt: Date.now()
            };
            addBlockWithUndo(block);
            const next = inbox.filter((x) => x.id !== item.id);
            setInbox(next);
            saveQuickInbox(next);
            flashStatus(`已转入 p.${currentPage} 笔记`);
          }}
          onAddDictFlashcard={async (entry: DictEntry) => {
            if (!activeDoc) return;
            const card: FlashcardRecord = {
              schemaVersion: 1,
              id: makeId("fc"),
              docId: activeDoc.id,
              blockId: "",
              physicalPage: currentPage,
              logicalPageLabel: getLogicalPageLabel(currentPage, activeDoc.pageOffset),
              type: "qa",
              front: `医学术语：${entry.term}`,
              back: `${entry.zh}${entry.note ? "\n" + entry.note : ""}`,
              fsrs: createInitialFsrsState(),
              updatedAt: Date.now()
            };
            await saveFlashcard(card);
            setFlashcards((prev) => [card, ...prev]);
            flashStatus(`已将 ${entry.term} 收进 FSRS 闪卡`);
          }}
          onDeltasUpdated={(next) => setDeltas(next)}
          onBatchHighlight={handleBatchHighlight}
          onSupabaseSync={async (cfg) => {
            try {
              const merged = await syncWithYakaobangSupabase(cfg, { schemaVersion: 1, updatedAt: Date.now(), blocks, strokes, flashcards });
              setBlocks(merged.blocks.filter((b) => !b.deletedAt));
              setStrokes(merged.strokes.filter((s) => !s.deletedAt));
              setFlashcards(merged.flashcards.filter((c) => !c.deletedAt));
              flashStatus("☁️ 已完成与鸭考帮 Supabase 云端双向同步");
            } catch (err) {
              flashStatus(`云同步失败：${err instanceof Error ? err.message : "网络异常"}`);
            }
          }}
          onPrintClean={() => {
            const prevDark = smartDark;
            if (prevDark) setSmartDark(false);
            window.setTimeout(() => {
              window.print();
              if (prevDark) setSmartDark(true);
            }, 200);
          }}
          onClose={() => setToolsOpen(false)}
          onFlash={flashStatus}
        />
      )}

      {occlusionBlock && occlusionBlock.imageDataUrl && (
        <OcclusionModal
          imageDataUrl={occlusionBlock.imageDataUrl}
          title={`p.${occlusionBlock.physicalPage}`}
          onSave={async (masks, prompt) => {
            if (!activeDoc) return;
            const card: FlashcardRecord = {
              schemaVersion: 1,
              id: makeId("fc_io"),
              docId: activeDoc.id,
              blockId: occlusionBlock.id,
              physicalPage: occlusionBlock.physicalPage,
              logicalPageLabel: occlusionBlock.logicalPageLabel,
              type: "image_occlusion",
              front: prompt,
              back: occlusionBlock.text,
              imageDataUrl: occlusionBlock.imageDataUrl,
              occlusionMasks: masks,
              fsrs: createInitialFsrsState(),
              updatedAt: Date.now()
            };
            await saveFlashcard(card);
            setFlashcards((prev) => [card, ...prev]);
            setOcclusionBlock(null);
            setRightTab("fsrs");
            flashStatus(`已创建图片遮挡卡（${masks.length} 个遮挡框）`);
          }}
          onClose={() => setOcclusionBlock(null)}
        />
      )}

      {penTool === "laser" && laserPos && (
        <div
          style={{
            position: "fixed",
            left: laserPos.x - 8,
            top: laserPos.y - 8,
            width: 16,
            height: 16,
            borderRadius: "50%",
            background: "#ef4444",
            boxShadow: "0 0 12px 4px rgba(239,68,68,0.85)",
            pointerEvents: "none",
            zIndex: 99
          }}
        />
      )}

      {lightboxImg && (
        <Lightbox
          imageDataUrl={lightboxImg}
          title={`${activeDoc?.fileName ?? "PDF"} · p.${currentPage}`}
          onClose={() => setLightboxImg(null)}
        />
      )}

      {statusMsg && (
        <div style={{ position: "fixed", bottom: 18, left: "50%", transform: "translateX(-50%)", padding: "8px 14px", borderRadius: 999, background: "var(--surface-elevated)", border: "1px solid var(--accent-brand)", boxShadow: "var(--shadow-float)", fontSize: 12, fontWeight: 600, zIndex: 60 }}>
          {statusMsg}
        </div>
      )}

      {cmdOpen && (
        <div onClick={() => setCmdOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", zIndex: 70, display: "flex", alignItems: "flex-start", justifyContent: "center", paddingTop: "12vh" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "min(92vw, 440px)", background: "var(--surface-panel)", border: "1px solid var(--border-subtle)", borderRadius: 14, boxShadow: "var(--shadow-float)", padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-secondary)" }}>{t(locale, "cmdPaletteTitle")} (Esc)</div>
            <button className="or-btn" onClick={() => { handleOpenFileViaPicker(); setCmdOpen(false); }}>📄 {t(locale, "openPdf")}</button>
            <button className="or-btn" onClick={() => { setPenTool("pen"); setShowInkBar(true); setCmdOpen(false); }}>✒ 切换钢笔书写</button>
            <button className="or-btn" onClick={() => { handleOpenLightbox(); setCmdOpen(false); }}>🔍 打开当前页看图灯箱</button>
            <button className="or-btn" onClick={() => { setRightTab("canvas"); setRightOpen(true); setCmdOpen(false); }}>🕸 打开无限画布</button>
            <button className="or-btn" onClick={() => { setRightTab("fsrs"); setRightOpen(true); setCmdOpen(false); }}>🧠 打开 FSRS 闪卡复习</button>
          </div>
        </div>
      )}
    </div>
  );
}
