import Link from "next/link";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { resumeVersions } from "@/db/schema";
import { diffCv, type LineOp } from "@/lib/cvdiff";
import { CvNav, NoUser, asUuid, day, h1, muted, page, visuallyHidden } from "../ui";

export const dynamic = "force-dynamic";

/** Runs of unchanged lines longer than this fold, keeping one line of context each side. */
const FOLD_AFTER = 4;

export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string; b?: string }>;
}) {
  const userId = process.env.DEFAULT_USER_ID;
  if (!userId) return <NoUser />;

  const params = await searchParams;
  const aId = asUuid(params.a);
  const bId = asUuid(params.b);

  const rows =
    aId && bId
      ? await db
          .select({
            id: resumeVersions.id,
            label: resumeVersions.label,
            text: resumeVersions.text,
            createdAt: resumeVersions.createdAt,
          })
          .from(resumeVersions)
          .where(and(eq(resumeVersions.userId, userId), inArray(resumeVersions.id, [aId, bId])))
      : [];

  const a = rows.find((r) => r.id === aId);
  const b = rows.find((r) => r.id === bId);

  if (!a?.text || !b?.text) {
    return (
      <main style={page}>
        <CvNav here="compare" />
        <h1 style={h1}>Compare versions</h1>
        <p style={muted}>
          Pick two versions on the <Link href="/cv">CV versions</Link> page.
        </p>
      </main>
    );
  }

  const { ops, counts } = diffCv(a.text, b.text);
  const nothingChanged = counts.added + counts.removed + counts.changed === 0;

  return (
    <main style={page}>
      <CvNav here="compare" />
      <header style={{ marginBottom: 24 }}>
        <h1 style={h1}>
          {a.label} <span style={muted}>→</span> {b.label}
        </h1>
        <p style={{ ...muted, margin: 0 }}>
          {day(a.createdAt)} → {day(b.createdAt)} ·{" "}
          {nothingChanged
            ? "no changes in content"
            : [
                counts.changed && `${counts.changed} reworded`,
                counts.added && `${counts.added} added`,
                counts.removed && `${counts.removed} removed`,
                `${counts.same} unchanged`,
              ]
                .filter(Boolean)
                .join(" · ")}{" "}
          · <Link href={`/cv/compare?a=${b.id}&b=${a.id}`}>Swap</Link>
        </p>
      </header>

      <div
        style={{
          border: "1px solid var(--line)",
          borderRadius: 8,
          background: "var(--panel)",
          padding: "6px 0",
          overflowX: "auto",
        }}
      >
        {fold(ops).map((block, i) =>
          block.kind === "fold" ? (
            <details key={i} style={{ padding: "4px 14px" }}>
              <summary style={{ ...muted, fontSize: 13 }}>{block.ops.length} unchanged lines</summary>
              {block.ops.map((op, j) => (
                <Line key={j} op={op} />
              ))}
            </details>
          ) : (
            <Line key={i} op={block.op} />
          ),
        )}
      </div>

      <p style={{ ...muted, fontSize: 13, marginTop: 14, maxWidth: 640 }}>
        Compared by logical line: a bullet the PDF wrapped differently, or restyled with a different
        bullet glyph or capitalization, is unchanged. A line counts as reworded when at least half its
        words survive; below that it shows as one line removed and another added.
      </p>
    </main>
  );
}

type Block = { kind: "line"; op: LineOp } | { kind: "fold"; ops: LineOp[] };

function fold(ops: LineOp[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i]!.kind !== "same") {
      out.push({ kind: "line", op: ops[i++]! });
      continue;
    }
    let j = i;
    while (j < ops.length && ops[j]!.kind === "same") j++;
    const run = ops.slice(i, j);
    // Keep a line of context next to each change; fold the middle.
    const keepHead = i > 0 ? 1 : 0;
    const keepTail = j < ops.length ? 1 : 0;
    if (run.length > FOLD_AFTER + keepHead + keepTail) {
      run.slice(0, keepHead).forEach((op) => out.push({ kind: "line", op }));
      out.push({ kind: "fold", ops: run.slice(keepHead, run.length - keepTail) });
      run.slice(run.length - keepTail).forEach((op) => out.push({ kind: "line", op }));
    } else {
      run.forEach((op) => out.push({ kind: "line", op }));
    }
    i = j;
  }
  return out;
}

const MARK: Record<LineOp["kind"], string> = { same: " ", added: "+", removed: "−", changed: "~" };
const LABEL: Record<LineOp["kind"], string> = {
  same: "unchanged",
  added: "added",
  removed: "removed",
  changed: "reworded",
};

function Line({ op }: { op: LineOp }) {
  const tint =
    op.kind === "added"
      ? { background: "var(--add-bg)", color: "var(--add-ink)" }
      : op.kind === "removed"
        ? { background: "var(--del-bg)", color: "var(--del-ink)" }
        : op.kind === "same"
          ? { color: "var(--muted)" }
          : {};

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "18px 1fr",
        gap: 6,
        padding: "3px 14px",
        ...tint,
      }}
    >
      <span aria-hidden style={{ fontFamily: "ui-monospace, monospace", opacity: 0.8 }}>
        {MARK[op.kind]}
      </span>
      <span>
        <span style={visuallyHidden}>{LABEL[op.kind]}: </span>
        {op.kind === "changed"
          ? op.words.map((w, i) =>
              w.kind === "same" ? (
                <span key={i}>{w.text}</span>
              ) : w.kind === "added" ? (
                <ins key={i} className="w">
                  {w.text}
                </ins>
              ) : (
                <del key={i} className="w">
                  {w.text}
                </del>
              ),
            )
          : op.kind === "removed"
            ? <del style={{ textDecorationThickness: 1 }}>{op.text}</del>
            : op.text}
      </span>
    </div>
  );
}
