/**
 * Version-to-version CV diff (ARCHITECTURE.md ADR-006, CV comparison).
 *
 * Line-level first, over logical lines (see cvtext.ts), so a rewrapped bullet
 * is not a change. Then, inside each region where the two versions disagree,
 * removed and added lines that are clearly the same bullet reworded are paired
 * and diffed word by word, because "changed one verb" and "replaced the whole
 * bullet" are different edits and should look different.
 *
 * Plain LCS rather than Myers: a CV is under two hundred logical lines, and
 * the quadratic table for that is a few hundred kilobytes.
 */

import { comparable, logicalLines } from "./cvtext";

export type WordOp = { kind: "same" | "added" | "removed"; text: string };

export type LineOp =
  | { kind: "same"; text: string }
  | { kind: "added"; text: string }
  | { kind: "removed"; text: string }
  | { kind: "changed"; before: string; after: string; words: WordOp[] };

export type CvDiff = {
  ops: LineOp[];
  counts: { same: number; added: number; removed: number; changed: number };
};

/** Below this word overlap, a removed and an added line are two different bullets. */
const PAIR_THRESHOLD = 0.5;

/** Bounds the LCS table. Far above any real CV; protects against a pasted book. */
const MAX_LINES = 2000;

export function diffCv(before: string, after: string): CvDiff {
  const a = logicalLines(before).slice(0, MAX_LINES);
  const b = logicalLines(after).slice(0, MAX_LINES);

  const raw = lcsOps(a, b, comparable);
  const ops = pairChanges(raw);

  const counts = { same: 0, added: 0, removed: 0, changed: 0 };
  for (const op of ops) counts[op.kind] += 1;
  return { ops, counts };
}

type Simple<T> = { kind: "same" | "added" | "removed"; value: T };

/** Longest-common-subsequence edit script. Removals precede additions within a gap. */
function lcsOps<T>(a: readonly T[], b: readonly T[], key: (t: T) => string): Simple<T>[] {
  const ka = a.map(key);
  const kb = b.map(key);
  const n = a.length;
  const m = b.length;

  // table[i][j] = LCS length of a[i..] and b[j..], flattened.
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        ka[i] === kb[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }

  const out: Simple<T>[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ka[i] === kb[j]) {
      out.push({ kind: "same", value: b[j]! });
      i++;
      j++;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      out.push({ kind: "removed", value: a[i]! });
      i++;
    } else {
      out.push({ kind: "added", value: b[j]! });
      j++;
    }
  }
  while (i < n) out.push({ kind: "removed", value: a[i++]! });
  while (j < m) out.push({ kind: "added", value: b[j++]! });
  return out;
}

/**
 * Within each run of non-matching lines, pairs each removed line with the most
 * similar added line that keeps the order intact, and turns the pair into a
 * single "changed" op. Unpaired lines stay as plain additions and removals.
 */
function pairChanges(ops: Simple<string>[]): LineOp[] {
  const out: LineOp[] = [];
  let k = 0;

  while (k < ops.length) {
    const op = ops[k]!;
    if (op.kind === "same") {
      out.push({ kind: "same", text: op.value });
      k++;
      continue;
    }

    const removed: string[] = [];
    const added: string[] = [];
    while (k < ops.length && ops[k]!.kind !== "same") {
      const cur = ops[k]!;
      (cur.kind === "removed" ? removed : added).push(cur.value);
      k++;
    }

    // Greedy, order-preserving: each removed line may only pair with an added
    // line after the previous pairing, so the output never reorders content.
    const pairedWith = new Map<number, number>();
    let floor = 0;
    for (let r = 0; r < removed.length; r++) {
      let best = -1;
      let bestScore = PAIR_THRESHOLD;
      for (let a = floor; a < added.length; a++) {
        const score = similarity(removed[r]!, added[a]!);
        if (score >= bestScore) {
          best = a;
          bestScore = score;
        }
      }
      if (best >= 0) {
        pairedWith.set(r, best);
        floor = best + 1;
      }
    }

    // Emit in reading order: walk both lists, flushing unpaired lines on each
    // side before the pair that follows them.
    let ai = 0;
    for (let r = 0; r < removed.length; r++) {
      const target = pairedWith.get(r);
      if (target === undefined) {
        out.push({ kind: "removed", text: removed[r]! });
        continue;
      }
      while (ai < target) out.push({ kind: "added", text: added[ai++]! });
      out.push({
        kind: "changed",
        before: removed[r]!,
        after: added[target]!,
        words: diffWords(removed[r]!, added[target]!),
      });
      ai = target + 1;
    }
    while (ai < added.length) out.push({ kind: "added", text: added[ai++]! });
  }

  return out;
}

function words(line: string): string[] {
  return comparable(line).match(/[\p{L}\p{N}+#.%$]+/gu) ?? [];
}

/** Dice coefficient over word multisets. Cheap, and order-insensitive on purpose. */
export function similarity(x: string, y: string): number {
  const wx = words(x);
  const wy = words(y);
  if (wx.length === 0 || wy.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const w of wx) counts.set(w, (counts.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of wy) {
    const c = counts.get(w);
    if (c) {
      shared++;
      counts.set(w, c - 1);
    }
  }
  return (2 * shared) / (wx.length + wy.length);
}

/**
 * Word-level diff of two lines. Tokens keep their trailing whitespace so the
 * output can be rendered by concatenation without re-spacing.
 */
export function diffWords(before: string, after: string): WordOp[] {
  const tokenize = (s: string) => s.match(/\S+\s*/g) ?? [];
  const ops = lcsOps(tokenize(before), tokenize(after), (t) => t.trim().toLowerCase());

  // Merge runs of the same kind so a rewritten phrase renders as one span.
  const merged: WordOp[] = [];
  for (const op of ops) {
    const last = merged[merged.length - 1];
    if (last && last.kind === op.kind) last.text += op.value;
    else merged.push({ kind: op.kind, text: op.value });
  }
  return merged;
}
