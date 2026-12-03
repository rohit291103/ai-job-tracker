import { sql } from "drizzle-orm";
import { db } from "@/db/client";
import { authorized } from "@/lib/auth";
import { composeDigest, daysSilent, newlyQuiet } from "@/lib/digest";
import type { ApplicationFact } from "@/lib/insights";
import { notificationsConfigured, sendTelegram } from "@/lib/notify";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Builds and sends the daily digest (ADR-007). Driven by a scheduler — the
 * Apps Script that already runs hourly can call this once a day, so no second
 * piece of infrastructure is needed.
 *
 * The window is a parameter rather than a stored cursor. A missed run therefore
 * leaves a gap rather than catching up, which is acceptable for a digest and
 * avoids a migration; persisting `users.last_digest_at` is the upgrade if daily
 * delivery ever has to be guaranteed.
 */
const DEFAULT_WINDOW_HOURS = 24;

export async function POST(req: Request) {
  if (!authorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const userId = process.env.DEFAULT_USER_ID;
  if (!userId) return Response.json({ error: "DEFAULT_USER_ID is not set" }, { status: 500 });

  const url = new URL(req.url);
  const requested = Number(url.searchParams.get("windowHours"));
  const windowHours =
    Number.isFinite(requested) && requested > 0 && requested <= 24 * 30
      ? requested
      : DEFAULT_WINDOW_HOURS;
  const dryRun = url.searchParams.get("dryRun") === "1";

  const now = new Date();
  const windowStart = new Date(now.getTime() - windowHours * 3_600_000);

  const factRows = (await db.execute(sql`
    select a.id, a.ats, a.applied_at, a.current_status, a.title,
           c.name as company,
           (select max(e.occurred_at) from events e where e.application_id = a.id) as last_event_at
      from applications a
      left join companies c on c.id = a.company_id
     where a.user_id = ${userId}
  `)) as unknown as Array<{
    id: string;
    ats: string | null;
    applied_at: string | Date;
    current_status: ApplicationFact["currentStatus"];
    title: string;
    company: string | null;
    last_event_at: string | Date | null;
  }>;

  const facts = factRows.map((r) => ({
    fact: {
      id: r.id,
      ats: r.ats,
      appliedAt: new Date(r.applied_at),
      currentStatus: r.current_status,
      // Unused by the ghosting predicate; the digest does not need the funnel.
      peakStage: 1,
      lastEventAt: r.last_event_at === null ? null : new Date(r.last_event_at),
      firstResponseAt: null,
    } satisfies ApplicationFact,
    company: r.company,
    title: r.title,
  }));

  const settings = (await db.execute(sql`
    select ghost_after_days from users where id = ${userId}
  `)) as unknown as Array<{ ghost_after_days: number | string }>;
  const ghostAfterDays = Number(settings[0]?.ghost_after_days ?? 14);

  const quietIds = new Set(
    newlyQuiet(
      facts.map((f) => f.fact),
      ghostAfterDays,
      now,
      windowHours,
    ).map((f) => f.id),
  );

  // Only events that represent someone replying. `applied` is this system
  // noticing its own work, which is not news.
  const eventRows = (await db.execute(sql`
    select e.type, a.title, c.name as company
      from events e
      join applications a on a.id = e.application_id
      left join companies c on c.id = a.company_id
     where e.user_id = ${userId}
       and e.created_at >= ${windowStart.toISOString()}
       and e.type not in ('applied', 'note')
     order by e.occurred_at desc
     limit 25
  `)) as unknown as Array<{ type: string; title: string; company: string | null }>;

  const reviewRows = (await db.execute(sql`
    select count(*)::int as count from raw_events
     where user_id = ${userId} and parse_error is not null
  `)) as unknown as Array<{ count: number }>;

  const digest = composeDigest(
    {
      wentQuiet: facts
        .filter((f) => quietIds.has(f.fact.id))
        .map((f) => ({
          company: f.company,
          title: f.title,
          daysSilent: daysSilent(f.fact, now),
        })),
      events: eventRows.map((e) => ({ company: e.company, title: e.title, type: e.type })),
      needsReview: Number(reviewRows[0]?.count ?? 0),
      windowHours,
    },
    { includeNames: process.env.DIGEST_INCLUDE_NAMES !== "false" },
  );

  if (digest.empty) {
    return Response.json({ sent: false, reason: "nothing to report", windowHours });
  }
  if (dryRun) {
    return Response.json({ sent: false, reason: "dry run", windowHours, text: digest.text });
  }
  if (!notificationsConfigured()) {
    return Response.json({ sent: false, reason: "notifications not configured", text: digest.text });
  }

  const result = await sendTelegram(digest.text);
  return Response.json({ ...result, windowHours });
}
