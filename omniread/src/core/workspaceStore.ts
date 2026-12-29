import { TimestampMs } from "../types/schema";

export interface SavedWorkspace {
  id: string;
  name: string;
  docId: string;
  docName: string;
  physicalPage: number;
  zoom: number;
  splitMode: boolean;
  syncOffset: number;
  collapseMode: boolean;
  updatedAt: TimestampMs;
}

export interface QuickCaptureItem {
  id: string;
  text: string;
  createdAt: TimestampMs;
}

const WS_KEY = "or_workspaces_v1";
const INBOX_KEY = "or_quick_inbox_v1";

export function loadWorkspaces(): SavedWorkspace[] {
  try {
    const raw = localStorage.getItem(WS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveWorkspaces(list: SavedWorkspace[]): void {
  try {
    localStorage.setItem(WS_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {
    // Ignore quota
  }
}

export function loadQuickInbox(): QuickCaptureItem[] {
  try {
    const raw = localStorage.getItem(INBOX_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveQuickInbox(list: QuickCaptureItem[]): void {
  try {
    localStorage.setItem(INBOX_KEY, JSON.stringify(list.slice(0, 200)));
  } catch {
    // Ignore quota
  }
}
