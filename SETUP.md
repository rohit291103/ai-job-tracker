# Setup

Phase 1: email ingestion. Gets your real application history into the database
and onto a dashboard. No domain, no DNS, no inbound mail infrastructure —
see [ADR-003](ARCHITECTURE.md#adr-003-apps-script-first-for-ingestion-cloudflare-email-routing-second).

## 1. Install

```bash
npm install
cp .env.example .env
```

## 2. Fill in `.env`

| Variable | Where it comes from |
|---|---|
| `DATABASE_URL` | Supabase dashboard → Project Settings → Database → Connection string → URI. Use the **pooled** string (port 6543) |
| `ANTHROPIC_API_KEY` | console.anthropic.com. Only used for mail the template matcher doesn't recognize |
| `INGEST_SECRET` | `openssl rand -hex 32` |
| `DEFAULT_USER_ID` | Step 3 below |
| `DASHBOARD_PASSWORD` | Any long password. Not needed for `npm run dev`; required once deployed, or every page returns 503 ([ADR-008](ARCHITECTURE.md#adr-008-the-pages-sit-behind-one-password)) |

## 3. Create your user row

The schema is already applied to the Supabase project. It has no rows yet. In
the Supabase SQL editor:

```sql
insert into users (email) values ('you@example.com')
returning id, inbound_token;
```

Put the returned `id` in `.env` as `DEFAULT_USER_ID`. (`inbound_token` is unused
in phase 1 — it exists for the forwarding adapter in ADR-001.)

## 4. Run it

```bash
npm run dev          # http://localhost:3000
npm test             # unit tests over all the pure logic
npm run typecheck
```

The dashboard will say nothing has been ingested yet. That's correct.

## 5. Make the endpoint reachable from Google

Apps Script runs on Google's servers, so it cannot reach `localhost`. Either:

- **Tunnel for now:** `cloudflared tunnel --url http://localhost:3000` (or ngrok)
  and use the public URL. Fine for the backfill.
- **Or deploy:** push to Vercel, set the same environment variables there, and
  use that URL. Better if you want the hourly trigger to keep working. Set
  `DASHBOARD_PASSWORD` there too: the dashboard holds your application history,
  and a deployment without it serves a 503 rather than serving that to anyone.
  The `/api` routes are unaffected; they keep their bearer secret.

## 6. Install the Apps Script

1. [script.google.com](https://script.google.com) → New project → paste
   [apps-script/Code.gs](apps-script/Code.gs).
2. Project Settings → Script Properties, add:
   - `API_URL` → `https://<your-url>/api/ingest`
   - `INGEST_SECRET` → the same value as in `.env`
3. Run `setup` once. Approve the Gmail scope.

   You will see an **"unverified app"** warning. Click Advanced → "Go to … (unsafe)".
   That warning is expected and correct: it is your own script, in your own
   account, and it has not been through Google's app verification — which is
   exactly why this approach needs no CASA assessment.

4. Run `backfill` once. It imports the last 365 days of application mail.
   Watch **Executions** for logs.

## 7. Check the results

Reload the dashboard. Then look at what didn't parse:

```sql
select received_at, parse_error, payload->>'from' as sender, payload->>'subject' as subject
from raw_events
where parse_error is not null
order by received_at desc
limit 50;
```

This is the feedback loop. `parse_error = 'unrecognized'` means neither the
templates nor the model could read it; `unresolved:<type>` means it was
understood but couldn't be matched to an application. Both are archived in full,
so fixing a pattern in [src/lib/templates.ts](src/lib/templates.ts) and
replaying is always possible — nothing is lost.

**Expect to iterate here.** The template patterns were written from the general
shape of ATS mail, not measured against a real corpus. Your inbox is the first
real test of them.

## 8. Install the browser extension

Optional, and separate from everything above — email ingestion works without
it. What it adds is the metadata email can't carry: the job description text and
the exact posting URL, captured at the moment you submit.

```sh
npm run ext:build      # writes .output/chrome-mv3
```

Then in Chrome: `chrome://extensions` → enable **Developer mode** →
**Load unpacked** → select `.output/chrome-mv3`. Use `npm run ext:dev` instead
if you want it to reload as you edit.

Open the extension's popup and fill in **Settings**:

- **Server URL** — the same public URL from step 5, with no trailing path.
- **Ingest token** — your `INGEST_SECRET`.

Two ways it captures:

- **Automatically**, on Greenhouse, Lever and Ashby. The extension watches for
  the submit request and records the application when it succeeds.
- **Manually**, with **Save this page** — works on any site, including Workday
  and company career pages. Use this one on anything that isn't those three.

**Treat automatic capture as unproven for now.** The submit endpoints are
matched by a documented heuristic that has never been checked against a real
submission on any of the three platforms — see the header comment in
[src/lib/capture.ts](src/lib/capture.ts). After your first real application
through one of them, confirm it landed:

```sql
select channel, payload ->> 'trigger' as trigger, payload ->> 'url' as url,
       parse_error, application_id
  from raw_events
 where channel = 'extension'
 order by received_at desc
 limit 20;
```

Nothing there means interception didn't fire. The reliable fix is ten minutes
with DevTools → Network → submit an application → read which POST actually
carries it, then tighten `isSubmitEndpoint`. Until then the manual button is the
dependable path, and the confirmation email still catches the application either
way.

The popup also shows the result of the last capture, so a failure is visible
rather than silent.

## 9. Turn on the daily digest (optional)

Everything above is pull — the numbers are right and you have to remember to
look. The digest pushes what became actionable since yesterday: replies that
landed, applications that crossed into silence, and mail that failed to parse.
Nothing else, because a total or a streak describes without prompting.

Create a bot with [@BotFather](https://t.me/BotFather), send it any message,
then read your chat id:

```sh
curl -s "https://api.telegram.org/bot<YOUR_TOKEN>/getUpdates" | python3 -m json.tool
```

Put both in `.env` as `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. See the text
without sending anything:

```sh
curl -X POST "$APP_URL/api/digest?dryRun=1" -H "authorization: Bearer $INGEST_SECRET"
```

Then have something call it once a day — the Apps Script already runs hourly,
so a date check inside it is enough; no second scheduler needed.

**One privacy note.** A digest naming companies sends your application history
to Telegram's servers, even in a private chat with your own bot. That is a real
export from a system whose whole posture is that this data stays private
([ADR-004](ARCHITECTURE.md#adr-004-aggregate-privately-there-is-no-public-profile)).
Set `DIGEST_INCLUDE_NAMES=false` to reduce every line to a count.

## 10. Compare CV versions

At [/cv](http://localhost:3000/cv), paste the text of each CV version you send,
with a label. Copying out of a PDF is fine: wrapping, bullet glyphs and
ligatures are normalized, so they never register as changes, and pasting the
same CV twice is refused rather than stored twice.

Then:

- **Diff two versions** to see what actually changed: reworded bullets word by
  word, added and removed ones whole.
- **Check a version against a posting**, pasted or captured by the extension.
  It lists what a keyword search for that posting would fail to find: terms
  missing entirely, and, more usefully, terms your CV has under a different
  name (Postgres for PostgreSQL, k8s for Kubernetes). Recruiter search and ATS
  ranking match words, not meaning, so the second list costs nothing to fix.

This needs no API key: the check is a skills list
([src/lib/skills.ts](src/lib/skills.ts)), not a model. When a posting uses a
technology the list doesn't know, the page shows it under "Other terms". That's
the cue to add an entry.

## What is not built yet

- **Platform capture for LinkedIn and Indeed** (build order step 4). Their
  interceptors stay feature-flagged and out of any distributed build
  ([§8](ARCHITECTURE.md#8-if-this-ever-goes-multi-user)).
- **Autofill and the question bank** (build order step 5). The extension
  captures today; it does not yet fill anything in.
- **Application detail view.** The dashboard is a list; the stitched email
  thread per application isn't rendered yet.
- **Database-level tests.** The append-only constraint and the status-derivation
  trigger are verified structurally but not behaviorally — that needs a
  throwaway Postgres, noted in [supabase/README.md](supabase/README.md).
- **Resume tailoring** ([§12](ARCHITECTURE.md#12-resume-tailoring-via-agent-skills)).
  CV comparison is built; drafting a tailored version from it is next.
- **CV file upload.** Paste only for now, so the text an ATS would extract from
  your actual PDF isn't checked yet.
