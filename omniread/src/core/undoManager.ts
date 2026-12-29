import type { UndoCommand } from "../types/schema";

const DEFAULT_MAX_STEPS = 200;
const COALESCE_WINDOW_MS = 1200;

export class UndoManager {
  private undoStack: UndoCommand[] = [];
  private redoStack: UndoCommand[] = [];
  private maxSteps: number;
  private listeners = new Set<() => void>();

  constructor(maxSteps = DEFAULT_MAX_STEPS) {
    this.maxSteps = maxSteps;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  execute(cmd: UndoCommand): void {
    cmd.apply();
    const top = this.undoStack[this.undoStack.length - 1];
    if (
      top &&
      cmd.coalesceKey &&
      top.coalesceKey === cmd.coalesceKey &&
      cmd.timestamp - top.timestamp <= COALESCE_WINDOW_MS
    ) {
      const merged: UndoCommand = {
        id: cmd.id,
        coalesceKey: cmd.coalesceKey,
        timestamp: cmd.timestamp,
        label: cmd.label,
        apply: cmd.apply,
        revert: top.revert
      };
      this.undoStack[this.undoStack.length - 1] = merged;
    } else {
      this.undoStack.push(cmd);
      if (this.undoStack.length > this.maxSteps) {
        this.undoStack.shift();
      }
    }
    this.redoStack = [];
    this.emit();
  }

  undo(): boolean {
    const cmd = this.undoStack.pop();
    if (!cmd) return false;
    cmd.revert();
    this.redoStack.push(cmd);
    this.emit();
    return true;
  }

  redo(): boolean {
    const cmd = this.redoStack.pop();
    if (!cmd) return false;
    cmd.apply();
    this.undoStack.push(cmd);
    this.emit();
    return true;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoCount(): number {
    return this.undoStack.length;
  }

  get redoCount(): number {
    return this.redoStack.length;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.emit();
  }
}
