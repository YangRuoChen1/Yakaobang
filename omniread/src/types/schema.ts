export type SchemaVersion = 1;
export type TimestampMs = number;
export type BlockID = string;
export type DocumentID = string;

export type ThemeId = "light" | "sepia" | "soft-dark" | "oled-dark";
export type LocaleId = "zh" | "en";

export type PenToolType =
  | "select"
  | "excerpt"
  | "pen"
  | "ballpoint"
  | "highlighter"
  | "dashed"
  | "tape"
  | "laser"
  | "eraser";

export type EraserMode = "stroke" | "highlighter_only" | "last_stroke";

export interface NormalizedRect {
  x: number; // 0..1
  y: number;
  w: number;
  h: number;
}

export interface TextQuoteAnchor {
  exact: string;
  prefix: string;
  suffix: string;
  charStart?: number;
  charEnd?: number;
}

export interface PageLabelRule {
  startPhysicalPage: number; // 1-based
  style: "decimal" | "roman_lower" | "roman_upper" | "alpha_lower" | "alpha_upper" | "none";
  prefix?: string;
  startValue: number;
}

export interface PageOffsetConfig {
  schemaVersion: SchemaVersion;
  source: "pdf_native" | "manual";
  rules: PageLabelRule[];
  manualOffset: number;
  updatedAt: TimestampMs;
}

export interface CropBoxConfig {
  enabled: boolean;
  insetX: number; // 0..0.35
  insetY: number; // 0..0.35
}

export interface DocumentRecord {
  schemaVersion: SchemaVersion;
  id: DocumentID;
  fingerprint: string;
  fileName: string;
  relativePath: string;
  format: "pdf" | "docx" | "epub" | "web_snapshot";
  fileSize: number;
  physicalPageCount: number;
  pageOffset: PageOffsetConfig;
  cropBox?: CropBoxConfig;
  lastMtimeMs: number;
  lastPhysicalPage: number;
  lastZoom: number;
  tags: string[];
  syncState: "local_only" | "placeholder" | "synced" | "conflict";
  updatedAt: TimestampMs;
  deletedAt?: TimestampMs;
}

export type BlockKind =
  | "highlight"
  | "excerpt_rect"
  | "note"
  | "heading"
  | "tape_mask"
  | "audio_marker"
  | "ai_summary";

export interface BlockRecord {
  schemaVersion: SchemaVersion;
  id: BlockID;
  docId: DocumentID;
  kind: BlockKind;
  physicalPage: number;
  logicalPageLabel: string;
  rects: NormalizedRect[];
  anchor?: TextQuoteAnchor;
  color: string;
  text: string;
  note?: string;
  imageDataUrl?: string; // Rectangular excerpt thumbnail captured directly from PDF canvas
  parentId?: BlockID; // MarginNote-style MindMap tree parent link
  tags: string[];
  backlinkIds: BlockID[];
  orderKey: string;
  audioRef?: {
    offsetSec: number;
    label?: string;
  };
  createdAt: TimestampMs;
  updatedAt: TimestampMs;
  deletedAt?: TimestampMs;
}

export interface InkPoint {
  x: number; // 0..1 normalized to page width
  y: number; // 0..1 normalized to page height
  p: number; // pressure 0..1
  t: number; // ms offset from stroke start
}

export interface InkStroke {
  schemaVersion: SchemaVersion;
  id: string;
  docId: DocumentID;
  physicalPage: number;
  tool: "pen" | "ballpoint" | "highlighter" | "dashed" | "tape";
  color: string;
  widthRatio: number; // normalized to page width
  opacity: number;
  blendMode: "source-over" | "multiply";
  points: InkPoint[];
  tapeRevealed?: boolean;
  audioOffsetSec?: number;
  createdAt: TimestampMs;
  updatedAt: TimestampMs;
  deletedAt?: TimestampMs;
}

export interface CanvasNode {
  schemaVersion: SchemaVersion;
  id: string;
  docId: DocumentID;
  blockId?: BlockID;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  parentId?: string;
  updatedAt: TimestampMs;
  deletedAt?: TimestampMs;
}

export type FsrsRating = 1 | 2 | 3 | 4; // Again | Hard | Good | Easy

export interface FsrsState {
  due: TimestampMs;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: 0 | 1 | 2 | 3; // New | Learning | Review | Relearning
}

export interface FlashcardRecord {
  schemaVersion: SchemaVersion;
  id: string;
  docId: DocumentID;
  blockId: BlockID;
  physicalPage: number;
  logicalPageLabel: string;
  type: "qa" | "cloze" | "image_occlusion";
  front: string;
  back: string;
  imageDataUrl?: string;
  occlusionMasks?: NormalizedRect[];
  fsrs: FsrsState;
  updatedAt: TimestampMs;
  deletedAt?: TimestampMs;
}

export interface TocEntry {
  id: string;
  title: string;
  physicalPage: number;
  level: number;
}

export interface JumpEntry {
  docId: DocumentID;
  physicalPage: number;
  timestamp: TimestampMs;
}

export interface SidecarExport {
  schemaVersion: SchemaVersion;
  exportedAt: string;
  document: DocumentRecord;
  blocks: BlockRecord[];
  strokes?: InkStroke[];
  flashcards?: FlashcardRecord[];
}

export interface UndoCommand {
  id: string;
  coalesceKey?: string;
  timestamp: TimestampMs;
  label: string;
  apply(): void;
  revert(): void;
}
