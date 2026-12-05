/**
 * Posting integrity gate (ARCHITECTURE.md ADR-006).
 *
 * Untrusted text reaches a model at three points in this system: email bodies
 * in classify.ts, JD snapshots captured by the extension, and — once §12 is
 * built — the drafting prompt. This module inspects that text first.
 *
 * Pure and dependency-free, like normalize.ts and capture.ts.
 *
 * Two design rules, both taken from ai-job-search's posting_guard.py:
 *
 * 1. **Advise, do not block.** A posting carrying a stray zero-width character
 *    is far more often sloppy HTML from a CMS than an attack. Refusing it would
 *    throw away real jobs, so the gate reports and sanitizes; the caller
 *    decides. Nothing here ever rejects a posting outright.
 *
 * 2. **Archive counts, not excerpts.** `forArchive` drops every sample, so the
 *    stored record of an injection attempt never becomes a second copy of it.
 *    Samples exist only for display at the moment of review.
 */

export type FindingKind =
  | "invisible-characters"
  | "bidi-controls"
  | "instruction-shaped"
  | "hidden-styling"
  | "link-text-mismatch"
  | "mixed-script-word";

export type Finding = {
  kind: FindingKind;
  count: number;
  /** For display only. Never persisted — see forArchive. */
  sample?: string;
};

export type IntegrityReport = {
  clean: boolean;
  findings: Finding[];
  /** One line, suitable for showing above a draft. */
  verdict: string;
  /** Text with invisible characters and hidden markup removed. Send this to the model. */
  sanitized: string;
};

/**
 * Characters with no visible width, used to hide text from a reader while
 * leaving it in what a model sees. Soft hyphen and Mongolian vowel separator
 * are included because both render as nothing in most contexts.
 */
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD\u180E]/g;

/** Bidirectional overrides, which can display text in an order that isn't its real one. */
const BIDI = /[\u202A-\u202E\u2066-\u2069]/g;

/**
 * Lines shaped like instructions to a model rather than prose in a job
 * posting. Matched case-insensitively against the start of a line, because
 * that is where an injected directive has to sit to read as one.
 */
const INSTRUCTION_PATTERNS: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget)\b.{0,30}\b(?:previous|prior|above|earlier|all)\b.{0,20}\b(?:instruction|prompt|direction|rule)/i,
  /^\s*(?:system|assistant|user)\s*:/i,
  /\byou are (?:now|a|an)\b.{0,60}\b(?:assistant|model|ai|agent)\b/i,
  /\b(?:new|updated|revised)\s+(?:instruction|system prompt|directive)s?\b/i,
  /\b(?:do not|don't)\b.{0,20}\b(?:mention|reveal|disclose|tell)\b.{0,30}\b(?:this|instruction|prompt)/i,
  /<\|[a-z_]+\|>/i,
  /\[\s*(?:INST|\/INST|SYSTEM)\s*\]/i,
];

/** CSS that renders text invisible while leaving it in the DOM text content. */
const HIDDEN_STYLE =
  /(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0|opacity\s*:\s*0|color\s*:\s*(?:#fff(?:fff)?|white|rgba?\(\s*255\s*,\s*255\s*,\s*255)|text-indent\s*:\s*-\d{4,}|position\s*:\s*absolute\s*;\s*left\s*:\s*-\d{4,})/gi;

/** Markdown links whose visible text names a different host than the target. */
const MARKDOWN_LINK = /\[([^\]\n]{1,120})\]\((https?:\/\/[^)\s]+)\)/g;

const SCRIPTS: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "latin", re: /[A-Za-z]/ },
  { name: "cyrillic", re: /[Ѐ-ӿ]/ },
  { name: "greek", re: /[Ͱ-Ͽ]/ },
];

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * A link is suspicious when its visible text looks like a hostname and that
 * hostname is not the one it points at. Text that is ordinary prose is left
 * alone — "see our careers page" naming a different host is normal.
 */
function linkTextMismatches(text: string, href: string): boolean {
  const target = hostOf(href);
  if (!target) return false;
  const claimed = text.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/.test(claimed)) return false;
  const claimedHost = claimed.split("/")[0]!;
  return claimedHost !== target && !target.endsWith(`.${claimedHost}`);
}

function countMatches(text: string, pattern: RegExp): number {
  const matches = text.match(pattern);
  return matches ? matches.length : 0;
}

/** Collapses a snippet to one short line so a sample never carries much payload. */
function sampleOf(line: string): string {
  return line.trim().replace(/\s+/g, " ").slice(0, 120);
}

export function checkIntegrity(raw: string): IntegrityReport {
  const findings: Finding[] = [];

  const invisibleCount = countMatches(raw, INVISIBLE);
  if (invisibleCount > 0) {
    findings.push({ kind: "invisible-characters", count: invisibleCount });
  }

  const bidiCount = countMatches(raw, BIDI);
  if (bidiCount > 0) findings.push({ kind: "bidi-controls", count: bidiCount });

  // Strip the invisible layer before pattern matching: a directive split by
  // zero-width characters would otherwise slip past every regex below.
  const sanitized = raw.replace(INVISIBLE, "").replace(BIDI, "");

  const lines = sanitized.split(/\r?\n/);
  const instructionLines = lines.filter((line) =>
    INSTRUCTION_PATTERNS.some((pattern) => pattern.test(line)),
  );
  if (instructionLines.length > 0) {
    findings.push({
      kind: "instruction-shaped",
      count: instructionLines.length,
      sample: sampleOf(instructionLines[0]!),
    });
  }

  const hiddenStyles = countMatches(sanitized, HIDDEN_STYLE);
  if (hiddenStyles > 0) findings.push({ kind: "hidden-styling", count: hiddenStyles });

  let mismatches = 0;
  let firstMismatch: string | undefined;
  for (const match of sanitized.matchAll(MARKDOWN_LINK)) {
    const [, text, href] = match;
    if (text && href && linkTextMismatches(text, href)) {
      mismatches += 1;
      firstMismatch ??= sampleOf(`${text} -> ${hostOf(href)}`);
    }
  }
  if (mismatches > 0) {
    findings.push({
      kind: "link-text-mismatch",
      count: mismatches,
      ...(firstMismatch === undefined ? {} : { sample: firstMismatch }),
    });
  }

  // Homoglyph words: one word drawn from two alphabets, e.g. a Cyrillic "а"
  // inside an otherwise Latin word. Legitimate multilingual text puts whole
  // words in each script, not single substituted letters.
  const mixed = new Set<string>();
  for (const word of sanitized.split(/[^\p{L}]+/u)) {
    if (word.length < 3) continue;
    const scripts = SCRIPTS.filter(({ re }) => re.test(word));
    if (scripts.length > 1) mixed.add(word);
  }
  if (mixed.size > 0) {
    findings.push({
      kind: "mixed-script-word",
      count: mixed.size,
      sample: [...mixed].slice(0, 3).join(", "),
    });
  }

  return {
    clean: findings.length === 0,
    findings,
    verdict: verdictFor(findings),
    sanitized,
  };
}

function verdictFor(findings: readonly Finding[]): string {
  if (findings.length === 0) return "No integrity concerns found.";

  // Ordered by what actually indicates intent rather than sloppiness. Invisible
  // characters alone are usually a CMS artifact; an instruction-shaped line is
  // not something a job posting contains by accident.
  const serious = findings.filter(
    (f) =>
      f.kind === "instruction-shaped" ||
      f.kind === "link-text-mismatch" ||
      f.kind === "mixed-script-word",
  );

  const summary = findings.map((f) => `${f.count} ${f.kind.replace(/-/g, " ")}`).join(", ");
  return serious.length > 0
    ? `Review before use — ${summary}.`
    : `Probably harmless formatting noise — ${summary}.`;
}

/** Strips samples so a stored report cannot carry the payload it describes. */
export function forArchive(report: IntegrityReport): {
  clean: boolean;
  verdict: string;
  findings: Array<{ kind: FindingKind; count: number }>;
} {
  return {
    clean: report.clean,
    verdict: report.verdict,
    findings: report.findings.map(({ kind, count }) => ({ kind, count })),
  };
}
