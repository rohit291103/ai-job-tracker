/**
 * Text preparation shared by the CV diff and the posting gap analysis
 * (ARCHITECTURE.md ADR-006, CV comparison).
 *
 * Both inputs usually arrive as text copied out of a PDF, and PDF copy-paste
 * carries noise that is not content: ligature glyphs, non-breaking spaces,
 * bullets rendered as a dozen different characters, and hard line breaks
 * wherever the typesetter wrapped a bullet. Comparing that raw would report a
 * rewrapped bullet as a rewritten one. Everything here exists to stop that.
 *
 * Pure and dependency-free, like normalize.ts.
 */

/** Characters with no visible width. Same set the integrity gate strips. */
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD\u180E]/g;

/** Glyphs that start a bullet in text copied from a PDF or a Word document. */
const BULLET = /^(?:[•·▪▫◦●○■□►▸‣⁃∙\-–—*]|\d{1,2}[.)])\s+/u;

/**
 * Words that cannot end a complete line. A line ending in one of these was cut
 * by the page width, not by the author, so the next line continues it even
 * when it starts with a capital ("…built with React and" / "Node.js to…").
 */
const DANGLING = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "by",
  "at", "from", "into", "via", "using", "across", "as", "&",
]);

export function cleanText(raw: string): string {
  return raw
    .normalize("NFKC") // \uFB01 → fi, full-width forms, compatibility spaces
    .replace(INVISIBLE, "")
    .replace(/[\u2018\u2019\u201B]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00A0/g, " ")
    .replace(/\r\n?/g, "\n");
}

/**
 * Splits text into logical lines: one per heading, bullet or paragraph, with
 * wrapped continuations joined back on. Blank lines and bullet glyphs are
 * dropped — both are layout, and neither should register as a change.
 */
export function logicalLines(raw: string): string[] {
  const out: string[] = [];
  let continuable = false;
  let inBullet = false;

  for (const physical of cleanText(raw).split("\n")) {
    const line = physical.replace(/[ \t]+/g, " ").trim();
    if (!line) {
      // A blank line ends a paragraph: nothing after it is a continuation.
      continuable = false;
      inBullet = false;
      continue;
    }

    const bullet = BULLET.exec(line);
    if (bullet) {
      out.push(line.slice(bullet[0].length));
      continuable = true;
      inBullet = true;
      continue;
    }

    const prev = out[out.length - 1];
    if (continuable && prev !== undefined && continues(prev, line, inBullet)) {
      out[out.length - 1] = prev.endsWith("-") ? prev + line : `${prev} ${line}`;
      continue;
    }

    out.push(line);
    inBullet = false;
    // A line ending in a colon is a heading or a lead-in; the next line starts
    // something new. Anything else can be continued.
    continuable = !line.endsWith(":");
  }

  return out;
}

function continues(prev: string, line: string, inBullet: boolean): boolean {
  if (/[.!?:;]$/.test(prev)) return false;
  if (/^[a-z(]/.test(line)) return true;
  // "…handling / 2M requests a day". Only inside a bullet: after a role line,
  // a line starting with a digit is usually its dates.
  if (inBullet && /^[\d$₹€£]/.test(line)) return true;
  if (prev.endsWith(",") || prev.endsWith("-")) return true;
  const lastWord = prev.split(" ").pop()!.toLowerCase();
  return DANGLING.has(lastWord);
}

/** Lowercased, whitespace-collapsed form used as an equality key. */
export function comparable(line: string): string {
  return line.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * A stable content fingerprint: the same CV pasted twice, wrapped differently,
 * hashes the same. Used to refuse duplicate versions.
 */
export async function contentHash(raw: string): Promise<string> {
  const canonical = logicalLines(raw).map(comparable).join("\n");
  const bytes = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
