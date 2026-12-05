import { describe, expect, it } from "vitest";
import { contentHash, logicalLines } from "./cvtext";
import { diffCv, diffWords, similarity } from "./cvdiff";

describe("logicalLines", () => {
  it("rejoins a bullet the PDF wrapped, and drops the bullet glyph", () => {
    const text = [
      "• Built a payments service handling 2M requests a day",
      "  with p99 latency under 80ms",
      "• Led migration to Kubernetes",
    ].join("\n");
    expect(logicalLines(text)).toEqual([
      "Built a payments service handling 2M requests a day with p99 latency under 80ms",
      "Led migration to Kubernetes",
    ]);
  });

  it("joins a capitalized continuation when the line before ends mid-phrase", () => {
    expect(logicalLines("• Rewrote the API layer using\nNode.js and Redis")).toEqual([
      "Rewrote the API layer using Node.js and Redis",
    ]);
  });

  it("keeps headings and role lines separate", () => {
    const text = "EXPERIENCE\nSoftware Engineer, Acme\nJan 2024 – Present\n• Shipped things.";
    expect(logicalLines(text)).toEqual([
      "EXPERIENCE",
      "Software Engineer, Acme",
      "Jan 2024 – Present",
      "Shipped things.",
    ]);
  });

  it("does not continue across a blank line", () => {
    expect(logicalLines("• Worked on search and\n\nranking")).toEqual([
      "Worked on search and",
      "ranking",
    ]);
  });

  it("normalizes PDF copy-paste artifacts", () => {
    // \uFB01 ligature, non-breaking space, zero-width space, curly apostrophe.
    expect(logicalLines("Pro\uFB01ciency\u00A0in Py\u200Bthon\u2019s ecosystem")).toEqual([
      "Proficiency in Python's ecosystem",
    ]);
  });
});

describe("contentHash", () => {
  it("is equal for the same CV wrapped differently", async () => {
    const a = "• Built a payments service handling\n2M requests a day\n• Led migration";
    const b = "- Built a payments service\n  handling 2M requests a day\n\n- Led migration";
    expect(await contentHash(a)).toBe(await contentHash(b));
  });

  it("differs when the content differs", async () => {
    expect(await contentHash("• Led migration")).not.toBe(await contentHash("• Led a migration"));
  });
});

describe("diffCv", () => {
  const base = [
    "EXPERIENCE",
    "• Built a payments service handling 2M requests a day",
    "• Led migration to Kubernetes",
    "• Mentored two interns",
  ].join("\n");

  it("reports nothing for an identical CV", () => {
    const d = diffCv(base, base);
    expect(d.counts).toEqual({ same: 4, added: 0, removed: 0, changed: 0 });
  });

  it("does not report a rewrapped bullet as a change", () => {
    const rewrapped = base.replace("handling 2M", "handling\n  2M");
    expect(diffCv(base, rewrapped).counts.same).toBe(4);
  });

  it("ignores case-only and bullet-glyph differences", () => {
    const restyled = base.replace(/•/g, "-").replace("Kubernetes", "kubernetes");
    expect(diffCv(base, restyled).counts.same).toBe(4);
  });

  it("pairs a reworded bullet and diffs it by word", () => {
    const edited = base.replace("Led migration to Kubernetes", "Led the migration to Kubernetes on EKS");
    const d = diffCv(base, edited);
    expect(d.counts).toEqual({ same: 3, added: 0, removed: 0, changed: 1 });

    const change = d.ops.find((op) => op.kind === "changed");
    expect(change).toBeDefined();
    if (change?.kind !== "changed") return;
    const added = change.words.filter((w) => w.kind === "added").map((w) => w.text.trim());
    expect(added).toEqual(["the", "on EKS"]);
  });

  it("treats a replaced bullet as removed and added, not changed", () => {
    const replaced = base.replace("Mentored two interns", "Published a paper on query planning");
    const d = diffCv(base, replaced);
    expect(d.counts).toEqual({ same: 3, added: 1, removed: 1, changed: 0 });
  });

  it("keeps an inserted bullet in reading order", () => {
    const inserted = base.replace(
      "• Led migration",
      "• Cut infrastructure cost by 30%\n• Led migration",
    );
    const kinds = diffCv(base, inserted).ops.map((op) => op.kind);
    expect(kinds).toEqual(["same", "same", "added", "same", "same"]);
  });
});

describe("similarity and diffWords", () => {
  it("scores a one-word edit high and an unrelated line low", () => {
    expect(similarity("Led migration to Kubernetes", "Led the migration to Kubernetes")).toBeGreaterThan(0.8);
    expect(similarity("Led migration to Kubernetes", "Published a paper")).toBeLessThan(0.2);
  });

  it("reconstructs both sides exactly from its ops", () => {
    const before = "Reduced p99 latency by 40% using Redis";
    const after = "Reduced p99 latency by 55% with a Redis cache";
    const ops = diffWords(before, after);
    const side = (keep: string) =>
      ops.filter((o) => o.kind === "same" || o.kind === keep).map((o) => o.text).join("");
    expect(side("removed").trim()).toBe(before);
    expect(side("added").trim()).toBe(after);
  });
});
