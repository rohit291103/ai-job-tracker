/**
 * The daily digest (ARCHITECTURE.md ADR-007).
 *
 * Pure. Takes facts the caller has already queried and returns the message
 * text; sending lives in notify.ts and the queries live in the route.
 *
 * What goes in follows §13's rule — every line has to be one that changes a
 * decision. That rules out totals, streaks and "you applied to 4 roles this
 * week", which describe without prompting. Three things qualify: applications
 * that *became* silent, events that landed, and mail that failed to parse.
 */
import { effectiveStatus, type ApplicationFact } from "./insights";

const DAY_MS = 86_400_000;

/**
 * Applications that crossed into silence inside the window.
 *
 * Not "everything currently quiet" — that list is the same every day and
 * quickly becomes wallpaper. Evaluating the ghosting predicate at both ends of
 * the window and taking the difference gives precisely what became actionable
 * since the last digest.
 */
export function newlyQuiet(
  facts: readonly ApplicationFact[],
  ghostAfterDays: number,
  now: Date,
  windowHours: number,
): ApplicationFact[] {
  const windowStart = new Date(now.getTime() - windowHours * 3_600_000);
  return facts.filter(
    (f) =>
      effectiveStatus(f, ghostAfterDays, now) === "ghosted" &&
      effectiveStatus(f, ghostAfterDays, windowStart) !== "ghosted",
  );
}

export function daysSilent(fact: ApplicationFact, now: Date): number {
  const last = fact.lastEventAt ?? fact.appliedAt;
  return Math.floor((now.getTime() - last.getTime()) / DAY_MS);
}

export type DigestItem = {
  company: string | null;
  title: string;
};

export type DigestInput = {
  wentQuiet: Array<DigestItem & { daysSilent: number }>;
  events: Array<DigestItem & { type: string }>;
  /** Mail that neither templates nor the model could read. */
  needsReview: number;
  windowHours: number;
};

export type DigestOptions = {
  /**
   * False reduces every line to a count. A digest naming companies exports
   * application history to the notification channel, which ADR-007 treats as a
   * real export even to a private chat.
   */
  includeNames: boolean;
};

export type Digest = {
  /** True when there is nothing worth sending. Callers should not send it. */
  empty: boolean;
  text: string;
};

function describe(item: DigestItem, includeNames: boolean): string {
  if (!includeNames) return "an application";
  return item.company ? `${item.company} — ${item.title}` : item.title;
}

/** Plain text, not Markdown: Telegram's MarkdownV2 escaping is a bug factory and buys nothing here. */
export function composeDigest(input: DigestInput, options: DigestOptions): Digest {
  const { wentQuiet, events, needsReview, windowHours } = input;
  const { includeNames } = options;

  if (wentQuiet.length === 0 && events.length === 0 && needsReview === 0) {
    return { empty: true, text: "" };
  }

  const window = windowHours === 24 ? "today" : `in the last ${windowHours} hours`;
  const lines: string[] = [`Job tracker — what changed ${window}`];

  if (events.length > 0) {
    lines.push("", `Replies (${events.length}):`);
    for (const event of events) {
      lines.push(`  ${event.type.replace(/_/g, " ")} — ${describe(event, includeNames)}`);
    }
  }

  if (wentQuiet.length > 0) {
    lines.push("", `Went quiet (${wentQuiet.length}) — follow up or write off:`);
    for (const item of wentQuiet) {
      const label = includeNames ? describe(item, true) : "an application";
      lines.push(`  ${label} (${item.daysSilent}d silent)`);
    }
  }

  if (needsReview > 0) {
    lines.push(
      "",
      `${needsReview} message${needsReview === 1 ? "" : "s"} could not be parsed. ` +
        `Until those are looked at, every number in /insights is biased.`,
    );
  }

  return { empty: false, text: lines.join("\n") };
}
