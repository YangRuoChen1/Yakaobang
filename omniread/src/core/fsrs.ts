import type { FsrsRating, FsrsState } from "../types/schema";

const DAY_MS = 24 * 60 * 60 * 1000;

export function createInitialFsrsState(now = Date.now()): FsrsState {
  return {
    due: now,
    stability: 0,
    difficulty: 5.0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    state: 0
  };
}

/**
 * Lightweight deterministic FSRS-inspired scheduler.
 * Supports Again(1) / Hard(2) / Good(3) / Easy(4) with stability & difficulty adaptation.
 */
export function scheduleFsrs(prev: FsrsState, rating: FsrsRating, now = Date.now()): FsrsState {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const nextDiff = clamp(prev.difficulty + (3 - rating) * 0.45, 1, 10);

  let nextStability = prev.stability;
  let scheduledDays = 1;
  let nextState: 0 | 1 | 2 | 3 = 2;
  let lapses = prev.lapses;

  if (prev.reps === 0) {
    if (rating === 1) {
      nextStability = 0.4;
      scheduledDays = 0; // retry in 10 min
      nextState = 1;
    } else if (rating === 2) {
      nextStability = 1.2;
      scheduledDays = 1;
    } else if (rating === 3) {
      nextStability = 3.0;
      scheduledDays = 3;
    } else {
      nextStability = 6.0;
      scheduledDays = 6;
    }
  } else if (rating === 1) {
    lapses += 1;
    nextStability = Math.max(0.5, prev.stability * 0.4);
    scheduledDays = 0; // retry in 10 min
    nextState = 3;
  } else {
    const mult = rating === 2 ? 1.2 : rating === 3 ? 2.15 : 2.95;
    const diffPenalty = 1 - (nextDiff - 5) * 0.04;
    nextStability = Math.max(1, prev.stability * mult * diffPenalty);
    scheduledDays = Math.max(1, Math.round(nextStability));
    nextState = 2;
  }

  const due = scheduledDays === 0 ? now + 10 * 60 * 1000 : now + scheduledDays * DAY_MS;

  return {
    due,
    stability: Number(nextStability.toFixed(2)),
    difficulty: Number(nextDiff.toFixed(2)),
    elapsedDays: Math.max(0, Math.round((now - prev.due) / DAY_MS)),
    scheduledDays,
    reps: prev.reps + 1,
    lapses,
    state: nextState
  };
}

export function formatIntervalLabel(days: number): string {
  if (days <= 0) return "10 分钟";
  if (days < 30) return `${days} 天`;
  const months = (days / 30).toFixed(1);
  return `${months} 月`;
}
