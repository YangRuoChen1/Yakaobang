import React, { useMemo, useRef, useState } from "react";
import type { BlockRecord, CanvasNode } from "../types/schema";

interface CanvasViewProps {
  blocks: BlockRecord[];
  nodes: CanvasNode[];
  onMoveNode: (block: BlockRecord, x: number, y: number) => void;
  onReparentBlock: (childId: string, parentId: string | undefined) => void;
  onJumpToBlock: (block: BlockRecord) => void;
}

/**
 * MarginNote-style interactive MindMap Tree + Free Canvas:
 * - Drag a card to reposition freely
 * - Drop a card onto another card to nest it as a child branch (parentId)
 * - Collapse / expand entire subtrees
 * - Auto-arrange into a clean horizontal mindmap tree
 * - Click "回源 ↗" to jump straight back to the PDF page with pulse highlight
 */
export const CanvasView: React.FC<CanvasViewProps> = ({
  blocks,
  nodes,
  onMoveNode,
  onReparentBlock,
  onJumpToBlock
}) => {
  const dragRef = useRef<{
    block: BlockRecord;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [hoverTargetId, setHoverTargetId] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const blockMap = useMemo(() => new Map(blocks.map((b) => [b.id, b])), [blocks]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string, BlockRecord[]>();
    for (const b of blocks) {
      if (b.parentId && blockMap.has(b.parentId)) {
        const list = map.get(b.parentId) ?? [];
        list.push(b);
        map.set(b.parentId, list);
      }
    }
    return map;
  }, [blocks, blockMap]);

  const hiddenByCollapse = useMemo(() => {
    const hidden = new Set<string>();
    const markDescendants = (pid: string) => {
      const kids = childrenByParent.get(pid) ?? [];
      for (const k of kids) {
        hidden.add(k.id);
        markDescendants(k.id);
      }
    };
    collapsedIds.forEach((cid) => markDescendants(cid));
    return hidden;
  }, [collapsedIds, childrenByParent]);

  const visibleBlocks = useMemo(() => blocks.filter((b) => !hiddenByCollapse.has(b.id)), [blocks, hiddenByCollapse]);

  const posFor = (b: BlockRecord, idx: number): { x: number; y: number } => {
    const existing = nodes.find((n) => n.blockId === b.id);
    if (existing) return { x: existing.x, y: existing.y };
    return { x: 16 + (idx % 2) * 155, y: 16 + Math.floor(idx / 2) * 110 };
  };

  const handleAutoTreeLayout = () => {
    const roots = blocks.filter((b) => !b.parentId || !blockMap.has(b.parentId));
    let nextY = 20;
    const visit = (b: BlockRecord, depth: number) => {
      const x = 16 + depth * 170;
      const kids = childrenByParent.get(b.id) ?? [];
      if (kids.length === 0 || collapsedIds.has(b.id)) {
        onMoveNode(b, x, nextY);
        nextY += b.imageDataUrl ? 132 : 96;
        return;
      }
      const startY = nextY;
      for (const k of kids) visit(k, depth + 1);
      const midY = (startY + nextY - 96) / 2;
      onMoveNode(b, x, Math.max(startY, midY));
    };
    for (const r of roots) visit(r, 0);
  };

  if (blocks.length === 0) {
    return (
      <div style={{ padding: 24, textAlign: "center", fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.6 }}>
        暂无脑图卡片。<br />
        试试顶栏笔刷栏里的 <strong>「✂ 框选摘录」</strong> 在 PDF 上拉框截公式/图片/段落，卡片会自动飞到这里！
      </div>
    );
  }

  const NODE_W = 144;
  const NODE_H = 56;

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div
        style={{
          padding: "6px 10px",
          borderBottom: "1px solid var(--border-subtle)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          fontSize: 10,
          color: "var(--text-secondary)"
        }}
      >
        <span>拖动卡片到另一张上即可成组为子分支</span>
        <button className="or-btn" style={{ height: 24, fontSize: 10 }} onClick={handleAutoTreeLayout}>
          🌳 一键树排
        </button>
      </div>

      <div
        style={{
          position: "relative",
          flex: 1,
          minHeight: 360,
          overflow: "auto",
          backgroundImage: "radial-gradient(var(--border-subtle) 1px, transparent 1px)",
          backgroundSize: "18px 18px"
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const d = dragRef.current;
          const nx = Math.max(8, d.origX + (e.clientX - d.startX));
          const ny = Math.max(8, d.origY + (e.clientY - d.startY));
          onMoveNode(d.block, nx, ny);

          // Hit test drop target for drag-to-nest reparenting
          let found: string | null = null;
          for (let i = 0; i < visibleBlocks.length; i++) {
            const cand = visibleBlocks[i];
            if (cand.id === d.block.id) continue;
            const p = posFor(cand, i);
            if (nx + NODE_W / 2 >= p.x && nx + NODE_W / 2 <= p.x + NODE_W && ny + 24 >= p.y && ny + 24 <= p.y + 84) {
              found = cand.id;
              break;
            }
          }
          setHoverTargetId(found);
        }}
        onPointerUp={() => {
          if (dragRef.current && hoverTargetId && hoverTargetId !== dragRef.current.block.id) {
            onReparentBlock(dragRef.current.block.id, hoverTargetId);
          }
          dragRef.current = null;
          setHoverTargetId(null);
        }}
      >
        <div style={{ position: "relative", width: 920, height: Math.max(580, visibleBlocks.length * 120) }}>
          {/* Bezier MindMap Tree Connectors */}
          <svg style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
            {visibleBlocks.map((b, i) => {
              if (!b.parentId || !blockMap.has(b.parentId)) return null;
              const pIdx = visibleBlocks.findIndex((x) => x.id === b.parentId);
              if (pIdx < 0) return null;
              const pPos = posFor(visibleBlocks[pIdx], pIdx);
              const cPos = posFor(b, i);
              const x1 = pPos.x + NODE_W;
              const y1 = pPos.y + NODE_H / 2;
              const x2 = cPos.x;
              const y2 = cPos.y + NODE_H / 2;
              const mx = (x1 + x2) / 2;
              return (
                <path
                  key={`edge_${b.id}`}
                  d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke="var(--accent-brand)"
                  strokeWidth={1.8}
                  strokeOpacity={0.65}
                />
              );
            })}
          </svg>

          {visibleBlocks.map((b, idx) => {
            const pos = posFor(b, idx);
            const kids = childrenByParent.get(b.id) ?? [];
            const isCollapsed = collapsedIds.has(b.id);
            const isDropTarget = hoverTargetId === b.id;
            return (
              <div
                key={b.id}
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).tagName === "BUTTON") return;
                  dragRef.current = { block: b, startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y };
                }}
                style={{
                  position: "absolute",
                  left: pos.x,
                  top: pos.y,
                  width: NODE_W,
                  padding: 8,
                  borderRadius: 10,
                  background: "var(--surface-elevated)",
                  border: isDropTarget ? "2px dashed var(--accent-brand)" : "1px solid var(--border-subtle)",
                  boxShadow: isDropTarget ? "0 0 0 3px var(--accent-soft)" : "0 4px 12px rgba(15,23,42,0.08)",
                  cursor: "grab",
                  userSelect: "none",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                  <span className="tabular-nums" style={{ fontSize: 10, fontWeight: 700, color: "var(--accent-brand)" }}>
                    p.{b.physicalPage}
                  </span>
                  <div style={{ display: "flex", gap: 3 }}>
                    {b.parentId && (
                      <button
                        title="拆出为独立根节点"
                        onClick={() => onReparentBlock(b.id, undefined)}
                        style={{ border: "none", background: "transparent", color: "var(--text-secondary)", fontSize: 10, cursor: "pointer", padding: 0 }}
                      >
                        ↗拆
                      </button>
                    )}
                    {kids.length > 0 && (
                      <button
                        title={isCollapsed ? "展开分支" : "折叠分支"}
                        onClick={() =>
                          setCollapsedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(b.id)) next.delete(b.id);
                            else next.add(b.id);
                            return next;
                          })
                        }
                        style={{ border: "1px solid var(--border-subtle)", background: "var(--surface-panel)", color: "var(--text-primary)", borderRadius: 4, fontSize: 9, padding: "0 3px", cursor: "pointer" }}
                      >
                        {isCollapsed ? `+${kids.length}` : "−"}
                      </button>
                    )}
                    <button
                      onClick={() => onJumpToBlock(b)}
                      style={{ border: "none", background: "transparent", color: "var(--accent-brand)", fontSize: 10, cursor: "pointer", padding: 0 }}
                    >
                      回源
                    </button>
                  </div>
                </div>
                {b.imageDataUrl && (
                  <img
                    src={b.imageDataUrl}
                    alt="excerpt"
                    draggable={false}
                    style={{ width: "100%", maxHeight: 72, objectFit: "contain", borderRadius: 6, border: "1px solid var(--border-subtle)", background: "#fff" }}
                  />
                )}
                <div style={{ fontSize: 11, lineHeight: 1.35, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" }}>
                  {b.text}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
