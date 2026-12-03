import { describe, expect, it } from "vitest";
import { composeDigest, daysSilent, newlyQuiet } from "./digest";
import type { ApplicationFact } from "./insights";

const NOW = new Date("2026-12-03T09:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

function fact(over: Partial<ApplicationFact> = {}): ApplicationFact {
  return {
    id: crypto.randomUUID(),
    ats: null,
    appliedAt: daysAgo(30),
    currentStatus: "applied",
    peakStage: 1,
    lastEventAt: daysAgo(30),
    firstResponseAt: null,
    ...over,
  };
}

describe("newlyQuiet", () => {
  it("reports only what crossed the threshold inside the window", () => {
    const justCrossed = fact({ lastEventAt: daysAgo(14.5) });
    const longQuiet = fact({ lastEventAt: daysAgo(90) });
    const stillFresh = fact({ lastEventAt: daysAgo(3) });

    const crossed = newlyQuiet([justCrossed, longQuiet, stillFresh], 14, NOW, 24);
    expect(crossed).toEqual([justCrossed]);
  });

  it("is empty when nothing changed, so a quiet day sends nothing", () => {
    const facts = [fact({ lastEventAt: daysAgo(90) }), fact({ lastEventAt: daysAgo(2) })];
    expect(newlyQuiet(facts, 14, NOW, 24)).toEqual([]);
  });

  it("never reports an application past the early stages", () => {
    const interviewing = fact({ currentStatus: "interview", lastEventAt: daysAgo(14.5) });
    expect(newlyQuiet([interviewing], 14, NOW, 24)).toEqual([]);
  });

  it("widens with the window", () => {
    const crossedThreeDaysAgo = fact({ lastEventAt: daysAgo(17) });
    expect(newlyQuiet([crossedThreeDaysAgo], 14, NOW, 24)).toEqual([]);
    expect(newlyQuiet([crossedThreeDaysAgo], 14, NOW, 24 * 7)).toEqual([crossedThreeDaysAgo]);
  });
});

describe("daysSilent", () => {
  it("counts from the last event, falling back to the application date", () => {
    expect(daysSilent(fact({ lastEventAt: daysAgo(20) }), NOW)).toBe(20);
    expect(daysSilent(fact({ lastEventAt: null, appliedAt: daysAgo(45) }), NOW)).toBe(45);
  });
});

describe("composeDigest", () => {
  const full = {
    wentQuiet: [{ company: "Acme", title: "Backend Engineer", daysSilent: 15 }],
    events: [{ company: "Globex", title: "Platform Engineer", type: "interview_invite" }],
    needsReview: 2,
    windowHours: 24,
  };

  it("sends nothing when nothing happened", () => {
    const digest = composeDigest(
      { wentQuiet: [], events: [], needsReview: 0, windowHours: 24 },
      { includeNames: true },
    );
    expect(digest.empty).toBe(true);
    expect(digest.text).toBe("");
  });

  it("leads with replies, because those are the ones with a deadline", () => {
    const text = composeDigest(full, { includeNames: true }).text;
    expect(text.indexOf("Replies")).toBeLessThan(text.indexOf("Went quiet"));
  });

  it("names companies and roles when allowed", () => {
    const text = composeDigest(full, { includeNames: true }).text;
    expect(text).toContain("Acme — Backend Engineer");
    expect(text).toContain("Globex — Platform Engineer");
    expect(text).toContain("interview invite");
    expect(text).toContain("15d silent");
  });

  it("exports no application detail when names are withheld", () => {
    const text = composeDigest(full, { includeNames: false }).text;
    expect(text).not.toContain("Acme");
    expect(text).not.toContain("Globex");
    expect(text).not.toContain("Backend Engineer");
    // The counts still have to survive, or the message says nothing at all.
    expect(text).toContain("Replies (1)");
    expect(text).toContain("Went quiet (1)");
  });

  it("falls back to the role alone when the company is unknown", () => {
    const text = composeDigest(
      { ...full, wentQuiet: [{ company: null, title: "Data Engineer", daysSilent: 20 }] },
      { includeNames: true },
    ).text;
    expect(text).toContain("Data Engineer (20d silent)");
  });

  it("says why unparsed mail matters rather than just counting it", () => {
    const text = composeDigest(full, { includeNames: true }).text;
    expect(text).toContain("2 messages could not be parsed");
    expect(text).toMatch(/biased/);
  });

  it("describes a non-daily window accurately", () => {
    expect(composeDigest({ ...full, windowHours: 24 }, { includeNames: true }).text).toContain(
      "what changed today",
    );
    expect(composeDigest({ ...full, windowHours: 168 }, { includeNames: true }).text).toContain(
      "in the last 168 hours",
    );
  });

  it("omits a section that has nothing in it", () => {
    const text = composeDigest(
      { wentQuiet: [], events: [], needsReview: 3, windowHours: 24 },
      { includeNames: true },
    ).text;
    expect(text).not.toContain("Replies");
    expect(text).not.toContain("Went quiet");
    expect(text).toContain("3 messages");
  });
});
