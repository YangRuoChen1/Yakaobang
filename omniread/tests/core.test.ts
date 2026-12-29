import assert from "node:assert/strict";
import test from "node:test";
import { cleanExtractedText } from "../src/core/textCleaner.ts";
import { getLogicalPageLabel, resolvePhysicalPageInput } from "../src/core/pageLabels.ts";
import { UndoManager } from "../src/core/undoManager.ts";
import { createInitialFsrsState, scheduleFsrs } from "../src/core/fsrs.ts";
import { simplifyInkPoints } from "../src/core/inkStore.ts";
import { isClientCompatible, mergeFieldLevel } from "../src/core/syncEngine.ts";
import { buildSamplePdfBytes } from "../src/core/samplePdf.ts";

test("textCleaner joins cross-line hyphens and preserves lists", () => {
  const input = "The electro-\ncardiogram shows peaked\nT waves.\n\n1. Calcium gluconate\n2. Insulin + glucose";
  const cleaned = cleanExtractedText(input);
  assert.equal(cleaned, "The electrocardiogram shows peaked T waves.\n\n1. Calcium gluconate\n2. Insulin + glucose");
});

test("pageLabels handles native roman/decimal rules and manual offset", () => {
  const nativeCfg = {
    schemaVersion: 1 as const,
    source: "pdf_native" as const,
    manualOffset: 0,
    updatedAt: 0,
    rules: [
      { startPhysicalPage: 1, style: "roman_lower" as const, startValue: 1 },
      { startPhysicalPage: 4, style: "decimal" as const, startValue: 1 }
    ]
  };
  assert.equal(getLogicalPageLabel(1, nativeCfg), "i");
  assert.equal(getLogicalPageLabel(3, nativeCfg), "iii");
  assert.equal(getLogicalPageLabel(4, nativeCfg), "1");
  assert.equal(resolvePhysicalPageInput("iii", nativeCfg, 10), 3);

  const manualCfg = { schemaVersion: 1 as const, source: "manual" as const, rules: [], manualOffset: 2, updatedAt: 0 };
  assert.equal(getLogicalPageLabel(5, manualCfg), "3");
  assert.equal(resolvePhysicalPageInput("3", manualCfg, 10), 5);
});

test("UndoManager executes, coalesces, undoes, and redoes cleanly", () => {
  const mgr = new UndoManager(5);
  let val = 0;
  const now = Date.now();
  mgr.execute({
    id: "c1",
    coalesceKey: "drag",
    timestamp: now,
    label: "move1",
    apply: () => { val = 1; },
    revert: () => { val = 0; }
  });
  mgr.execute({
    id: "c2",
    coalesceKey: "drag",
    timestamp: now + 200,
    label: "move2",
    apply: () => { val = 2; },
    revert: () => { val = 1; }
  });
  assert.equal(val, 2);
  assert.equal(mgr.undoCount, 1);
  assert.equal(mgr.undo(), true);
  assert.equal(val, 0);
  assert.equal(mgr.redo(), true);
  assert.equal(val, 2);
});

test("FSRS scheduler adapts intervals and tracks lapses", () => {
  const now = 1_700_000_000_000;
  const init = createInitialFsrsState(now);
  const good1 = scheduleFsrs(init, 3, now);
  assert.equal(good1.reps, 1);
  assert.ok(good1.scheduledDays >= 1);

  const easy2 = scheduleFsrs(good1, 4, now + good1.scheduledDays * 86400_000);
  assert.ok(easy2.scheduledDays > good1.scheduledDays);

  const again3 = scheduleFsrs(easy2, 1, now + 100_000_000);
  assert.equal(again3.lapses, 1);
  assert.equal(again3.scheduledDays, 0);
});

test("simplifyInkPoints reduces collinear noise and preserves endpoints", () => {
  const pts = [
    { x: 0, y: 0, p: 0.5, t: 0 },
    { x: 0.25, y: 0.0001, p: 0.5, t: 10 },
    { x: 0.5, y: 0, p: 0.5, t: 20 },
    { x: 0.75, y: -0.0001, p: 0.5, t: 30 },
    { x: 1, y: 0, p: 0.5, t: 40 }
  ];
  const out = simplifyInkPoints(pts, 0.002);
  assert.equal(out.length, 2);
  assert.equal(out[0].x, 0);
  assert.equal(out[1].x, 1);
});

test("syncEngine merges field-level LWW and detects concurrent conflicts", () => {
  const { merged, conflicts } = mergeFieldLevel(
    "blk_1",
    { text: "local edit", color: "yellow" },
    { text: 1000, color: 500 },
    { text: "remote edit", color: "blue" },
    { text: 1500, color: 20000 }
  );
  assert.equal(merged.text, "remote edit");
  assert.equal(merged.color, "blue");
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].field, "text");
  assert.equal(isClientCompatible("0.1.0"), true);
  assert.equal(isClientCompatible("9.9.9"), false);
});

test("samplePdf generator emits valid PDF 1.4 bytes with 3 pages", () => {
  const bytes = buildSamplePdfBytes();
  const txt = new TextDecoder().decode(bytes);
  assert.ok(txt.startsWith("%PDF-1.4\n"));
  assert.ok(txt.includes("/Count 3"));
  assert.ok(txt.trimEnd().endsWith("%%EOF"));
});
