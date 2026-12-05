import Link from "next/link";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db/client";
import { resumeVersions } from "@/db/schema";
import { logicalLines } from "@/lib/cvtext";
import { addVersion, deleteVersion } from "./actions";
import { Banner, CvNav, NoUser, Section, asUuid, cell, day, h1, muted, page, visuallyHidden } from "./ui";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  label: "Give the version a label, so you can tell it apart later.",
  short: "That's too short to be a CV. Paste the whole document.",
  long: "That's over 100,000 characters, which is longer than any CV. Check what was pasted.",
  duplicate: "That exact text is already stored.",
};

type Search = { added?: string; duplicate?: string; error?: string };

export default async function CvPage({ searchParams }: { searchParams: Promise<Search> }) {
  const userId = process.env.DEFAULT_USER_ID;
  if (!userId) return <NoUser />;

  const params = await searchParams;
  const rows = await db
    .select({
      id: resumeVersions.id,
      label: resumeVersions.label,
      text: resumeVersions.text,
      createdAt: resumeVersions.createdAt,
    })
    .from(resumeVersions)
    .where(and(eq(resumeVersions.userId, userId), isNotNull(resumeVersions.text)))
    .orderBy(desc(resumeVersions.createdAt));

  const versions = rows.map((r) => ({
    id: r.id,
    label: r.label,
    createdAt: r.createdAt,
    lines: logicalLines(r.text ?? "").length,
    words: (r.text ?? "").split(/\s+/).filter(Boolean).length,
  }));

  const added = versions.find((v) => v.id === asUuid(params.added));
  const duplicate = versions.find((v) => v.id === asUuid(params.duplicate));
  const error = params.error ? ERRORS[params.error] : undefined;

  return (
    <main style={page}>
      <CvNav here="versions" />
      <header style={{ marginBottom: 24 }}>
        <h1 style={h1}>CV versions</h1>
        <p style={{ ...muted, margin: 0, maxWidth: 640 }}>
          Store each version you send. Comparing two shows what actually changed between them;
          checking one against a posting shows what a keyword search for that posting would fail to
          find.
        </p>
      </header>

      {added && <Banner tone="ok">Stored “{added.label}”.</Banner>}
      {duplicate && (
        <Banner tone="warn">
          Not stored: that text is identical to “{duplicate.label}”, from {day(duplicate.createdAt)}.
          Same content wrapped differently counts as identical.
        </Banner>
      )}
      {error && <Banner tone="warn">{error}</Banner>}

      {versions.length > 0 && (
        <Section title={`${versions.length} stored`}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 620 }}>
              <thead>
                <tr style={{ textAlign: "left", ...muted }}>
                  {["Label", "Added", "Lines", "Words", ""].map((h, i) => (
                    <th key={i} style={{ ...cell, fontWeight: 500, whiteSpace: "nowrap" }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {versions.map((v, i) => {
                  const previous = versions[i + 1];
                  return (
                    <tr key={v.id}>
                      <td style={cell}>{v.label}</td>
                      <td style={{ ...cell, whiteSpace: "nowrap" }}>{day(v.createdAt)}</td>
                      <td style={cell}>{v.lines}</td>
                      <td style={cell}>{v.words}</td>
                      <td style={{ ...cell, whiteSpace: "nowrap", fontSize: 13 }}>
                        <span style={{ display: "inline-flex", gap: 12, alignItems: "baseline" }}>
                          {previous && (
                            <Link href={`/cv/compare?a=${previous.id}&b=${v.id}`}>
                              Changes since “{previous.label}”
                            </Link>
                          )}
                          <Link href={`/cv/gap?resume=${v.id}`}>Check against a posting</Link>
                          <DeleteButton id={v.id} />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {versions.length >= 2 && (
        <Section title="Compare any two">
          <form action="/cv/compare" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <label>
              <span style={visuallyHidden}>Older version</span>
              <select name="a" defaultValue={versions[1]!.id}>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} ({day(v.createdAt)})
                  </option>
                ))}
              </select>
            </label>
            <span aria-hidden style={muted}>→</span>
            <label>
              <span style={visuallyHidden}>Newer version</span>
              <select name="b" defaultValue={versions[0]!.id}>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} ({day(v.createdAt)})
                  </option>
                ))}
              </select>
            </label>
            <button type="submit">Compare</button>
          </form>
        </Section>
      )}

      <Section
        title={versions.length === 0 ? "Add your first version" : "Add a version"}
        note="Paste the text of the document as sent. Copying out of a PDF is fine: line wrapping, bullet glyphs and ligatures are normalized, so they never register as changes. This stays in your own database and is never sent anywhere."
      >
        <form action={addVersion} style={{ display: "grid", gap: 10 }}>
          <label style={{ display: "grid", gap: 4, maxWidth: 420 }}>
            <span style={{ fontSize: 13 }}>Label</span>
            <input
              type="text"
              name="label"
              required
              maxLength={80}
              placeholder="e.g. Backend, Dec 2026"
              autoComplete="off"
            />
          </label>
          <label style={{ display: "grid", gap: 4 }}>
            <span style={{ fontSize: 13 }}>Text</span>
            <textarea name="text" required spellCheck={false} />
          </label>
          <div>
            <button type="submit">Store version</button>
          </div>
        </form>
      </Section>
    </main>
  );
}

/** Two clicks without JavaScript: the first reveals the button that deletes. */
function DeleteButton({ id }: { id: string }) {
  return (
    <details style={{ display: "inline-block" }}>
      <summary style={{ ...muted, listStyle: "none" }}>Delete</summary>
      <form action={deleteVersion} style={{ marginTop: 6 }}>
        <input type="hidden" name="id" value={id} />
        <button type="submit" className="quiet" style={{ color: "var(--del-ink)" }}>
          Delete permanently
        </button>
      </form>
    </details>
  );
}
