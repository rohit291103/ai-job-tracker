# Architecture

Design notes for a personal job-application tracker, with the decisions recorded so the reasoning
survives. Sections 1–5 and 9's first step are built; the rest is still design.

**Scope:** built for a single user first. A section near the end covers what changes if it ever
goes multi-user, and which decisions are worth making now to keep that door open.

---

## 1. Capture

### Why there is no "connect your job boards" feature

No major board exposes an API for your own application history:

- **LinkedIn** — API access is partner-gated; no endpoint exposes applications you've submitted.
- **Indeed** — the public job-seeker API was retired.
- **Naukri** — nothing public.

Scraping a logged-in session from a server is fragile (markup changes constantly) and risks
account restriction. So OAuth-and-sync, the feature everyone assumes exists, is not available as a
product primitive.

### What is universal: the confirmation email

Every application produces one. Greenhouse, Lever, Workday, Ashby, SmartRecruiters, iCIMS, Taleo
and LinkedIn Easy Apply all send templated confirmations from recognizable senders. The inbox is
the only place where every application converges.

More importantly, the inbox carries *everything that happens next* — recruiter replies, online
assessment links, interview invitations, rejections. Status tracking is almost entirely an email
problem, not a job-board problem.

### Three channels

1. **Email — the backbone and the status engine.** Establishes that an application exists, then
   drives every subsequent state change. Works retroactively: pointing it at an existing mailbox
   reconstructs history immediately, before any other component exists.
2. **Browser extension — the enricher.** Captures what email never contains: the job description
   text (postings get taken down right when you need them to prep), which resume version was sent,
   the salary figure entered, the answers to screening questions.
3. **Manual entry.** The long tail. Always needed; not worth pretending otherwise.

---

## 2. Email ingestion

### ADR-001: Ingest email by forwarding, not Gmail OAuth

**Decision:** each user gets a unique inbound address (`u_<token>@in.<domain>`) and sets up one
Gmail filter that forwards application mail to it. The system never connects to the mailbox.

**Why.** Reading message bodies requires Google's `gmail.readonly` scope, which is *restricted*.
In test mode it's free and unrestricted for up to 100 users — fine for personal use. Going public
means an annual third-party CASA security assessment, plus privacy policy, domain verification,
demo video and limited-use disclosure. That is real money and weeks of process, and it would be
discovered at exactly the wrong moment.

Forwarding sidesteps the scope entirely:

- No OAuth, no restricted scope, no CASA. The public-launch blocker never materializes.
- Only explicitly forwarded mail is ever received — a materially stronger privacy position than
  holding read access to someone's entire inbox, and a defensible claim rather than a hedge.
- Receiving is cheap: Cloudflare Email Routing (free) delivers the raw message to a Worker;
  Postmark or SendGrid inbound webhooks are equivalent.

**Costs accepted.** One-time setup friction — Gmail requires verifying a forwarding address, and
the user has to create the filter. Coverage is bounded by the filter's accuracy, which is also the
point.

**Consequence.** Build the forwarding path first even for single-user. It's less work than OAuth
and it's the path that survives contact with users. Keep ingestion behind an interface so an OAuth
adapter can be added later if zero-setup onboarding ever justifies the compliance cost.

### Classification

Confirmation emails are *templated*, so most of the work needs no model at all:

1. **Template matcher first.** Sender-domain plus subject/body patterns per known ATS. Handles the
   large majority deterministically, for free, with no latency.
2. **Model fallback** for anything unmatched, extracting company, role, ATS and event type.
3. **Archive the raw payload always** (see §5), so a parser fix can be replayed over history.

Naukri is the hard case: it sends very high volumes of job alerts, recruiter mailers and promos.
A sender-domain rule is not enough. Gate on subject/body patterns for an actual application event,
then let the model confirm. Build a labeled set from real mail and measure the false-positive rate
before trusting it — a false positive creates a phantom application, which is worse than a miss.

---

## 3. Extension capture

### Don't scrape the DOM — intercept the network

LinkedIn, Indeed and most modern ATS front-ends are SPAs whose markup changes often, but whose
**submit request is stable**. Hooking the network layer is both more robust and gives structured
JSON instead of inferred text.

MV3 supports injecting into the page's own JS context via `world: "MAIN"` (Chrome 111+):

```json
// manifest.json
"content_scripts": [
  { "matches": ["https://*.example.com/*"], "js": ["interceptor.js"],
    "world": "MAIN", "run_at": "document_start" },
  { "matches": ["https://*.example.com/*"], "js": ["relay.js"],
    "world": "ISOLATED", "run_at": "document_start" }
]
```

```js
// interceptor.js — runs in the page, sees the requests the app itself makes
const origFetch = window.fetch;
window.fetch = async function (...args) {
  const res = await origFetch.apply(this, args);
  try {
    const url = typeof args[0] === "string" ? args[0] : args[0].url;
    if (isSubmitEndpoint(url)) {
      window.postMessage({
        __jt: true,
        url,
        body: args[1]?.body,
        payload: await res.clone().json().catch(() => null),
      }, "*");
    }
  } catch {}
  return res;
};
```

`relay.js` (isolated world) listens for `__jt` messages and forwards them to the background worker
via `chrome.runtime.sendMessage`; the worker POSTs to the API. `XMLHttpRequest` needs the same
treatment — some sites still use it.

**Finding each endpoint:** DevTools → Network → filter XHR → submit one application → read what
fired. Roughly ten minutes per platform, and the result is far more durable than a CSS selector.

### Per-platform notes

| Platform | Approach | Notes |
|---|---|---|
| **Greenhouse / Lever / Ashby** | URL pattern + predictable form fields | Easiest case. Stable field names, good autofill targets. |
| **Workday** | Hard | Nested iframes, per-tenant account creation, multi-step wizards. Roughly 40% of enterprise applications and the reason every competitor's autofill is weakest here. Do not promise it early. |
| **LinkedIn Easy Apply** | Intercept the submit call; confirmation-modal observer as fallback | Also sends a clean "Your application was sent to X" email as a safety net. |
| **Indeed** | Two distinct paths | *Apply on company site* redirects to the real ATS — generic capture handles it and Indeed is irrelevant. *Indeed Apply* (on-site modal) is the one to intercept. |
| **Naukri** | Email capture is sufficient | Mostly one-click apply, so the extension adds little. The work here is noise filtering, not capture. |

**Backfill.** Each platform has an "applied jobs" view. Rather than writing a scraper, have a
content script read the rendered list while the user scrolls it themselves — one-time, in their own
session, no automated traffic.

**Built so far.** Generic capture for Greenhouse, Lever and Ashby, plus a manual "save this page"
button that works anywhere. Structure: an unlisted script patches `fetch` and `XMLHttpRequest` in
the page context, an isolated-world content script injects it and relays what it reports, and the
background worker POSTs to `/api/capture`. WXT recommends `injectScript` over a `world: "MAIN"`
content script, because a MAIN-world script cannot reach the extension APIs — the relay pair is
needed either way.

Two things are deliberately narrow. The extension reports only *that* a submission happened plus
its URL and method; it never reads the request body, which would mean handling names, addresses and
screening answers for no gain, since the server derives what it needs from page metadata. And
automatic capture is confined to three hosts, with the manual button relying on `activeTab` — so
broad page access only ever happens on an explicit click.

**What is unproven:** `isSubmitEndpoint` is a heuristic and has not been checked against a real
submission on any of the three platforms. The ten minutes of DevTools work described above is
exactly what closes that gap, and until it is done the manual button is the reliable path. A false
positive is cheap here for a structural reason: the same application also arrives by confirmation
email, so entity resolution collapses the pair rather than inventing a second record.

**On bot detection.** Indeed in particular runs aggressive detection (Cloudflare plus their own
fingerprinting). An extension acting inside a real browsing session is a human browsing; a headless
automation script hitting the same endpoints is not, and will be blocked. Stay in the extension.

---

## 4. Entity resolution

**This is the hard engineering problem**, not capture.

A single application can arrive as: an extension event
(`boards.greenhouse.io/acme/jobs/4839`), a confirmation email from `no-reply@greenhouse.io`
("Senior PM at Acme"), and a recruiter reply three days later from `jane@acme.com`. Collapsing
those into one record is where this kind of product succeeds or fails. A wrong merge corrupts
history; no merge produces duplicate soup.

Matching key:

- **Company** normalized to a root domain, never a display string — "Acme Inc.", "Acme Corp" and
  `acme.com` must resolve to one entity.
- **Title** normalized (case, seniority prefixes, requisition IDs stripped).
- **A ±7-day window.**
- A model as tiebreaker on ambiguous pairs, and a UI affordance for "these look like the same
  thing — merge?"

Never let resolution be irreversible. Which leads to the data model.

---

## 5. Data model

Two principles, both of which exist to make being wrong survivable:

**Events are immutable and source-tagged.** An `application` has many `events`. Status is never
overwritten — events are appended and current state is *derived*. When matching gets something
wrong, there's an audit trail to unwind instead of a silently corrupted row.

**Raw payloads are archived forever.** A `raw_events` table stores every inbound message and
extension payload unparsed. When a site changes its markup, or the classifier improves, history can
be replayed rather than lost. This table is also the eval set for the classifier.

Sketch:

```
users              id, email, inbound_token
companies          id, name, root_domain, normalized_name
applications       id, user_id, company_id, title, normalized_title,
                   source, external_url, applied_at, current_status (derived)
events             id, user_id, application_id, type, occurred_at,
                   source, raw_event_id            -- append-only
raw_events         id, user_id, channel, received_at, payload (jsonb),
                   parsed_at, parser_version
resume_versions    id, user_id, label, file_ref, created_at
job_descriptions   id, application_id, text, captured_at
question_bank      id, user_id, normalized_question, answer, updated_at
```

`user_id` is on every table from the first migration, with UUID keys — see §8.

---

## 6. Autofill and the question bank

**Autofill stops before the submit button.** The extension fills every field it can — years of
experience, work authorization, notice period, salary, screening questions — then waits. The user
reads it and submits.

This is a deliberate line. It keeps essentially all of the time saved, keeps a human on the
judgment calls, and produces no traffic pattern that looks automated. Auto-submitting, by contrast,
risks the account (platforms detect and restrict automated bulk applying) and converts poorly
anyway — mass one-click applying has a weak response rate precisely because it's frictionless for
everyone.

**The question bank is the compounding piece.** Store every question ever encountered, keyed by
normalized question text, with the answer given. After ~30 applications it covers nearly
everything, including the odd one-offs. The model is only invoked for genuinely new questions, and
its answer is written back. This is the feature that gets used daily.

---

## 7. Cost model

Deliberately shaped so the expensive feature is the one worth charging for.

**Classification is cheap.** At ~1,000 users × 40 applications/month × ~8 emails each ≈ 320k
emails/month, at roughly 1,200 input + 80 output tokens per email on Claude Haiku 4.5
($1 / $5 per MTok): about **$510/month**. The Batch API halves anything not latency-sensitive. The
template matcher from §2 handling ~85% deterministically drops it under **$100/month**.

Prompt caching matters here: the classifier's system prompt and few-shot examples are byte-identical
on every call, so they belong in the cached prefix with the email body last, after the final
breakpoint.

**Resume tailoring is the real cost driver.** Long inputs on an Opus-tier model run roughly $0.07
per tailoring; a user doing 40/month costs ~$3 on that feature alone — several times their entire
classification cost.

So the tiering falls out of the unit economics rather than being guessed at: **tracking and
classification are free, tailoring is paid.**

---

## 8. If this ever goes multi-user

Build for one user. But a few decisions are cheap today and genuinely painful to retrofit:

1. **`user_id` on every table from the first migration, UUID keys.** One hardcoded row initially.
   Retrofitting tenancy across a schema with months of code written against it is the worst version
   of this.
2. **Config-driven API base URL in the extension.** Never hardcode `localhost`.
3. **Ingestion behind a queue, not in a request handler.** Even a single `jobs` table and a worker
   loop. Synchronous ingestion works fine for one user and has to be torn out later.
4. **`raw_events` from day one** (§5).
5. **Platform-specific interceptors behind a feature flag** — see below.

### What gets harder

**The LinkedIn and Indeed interceptors can't ship in a public product.** Intercepting your own
session as a single user is unremarkable. Distributing software that automates LinkedIn is a
different matter: LinkedIn pursues it, and the people who bear the consequence are users whose
accounts get restricted. Flagged, removing it is a config change; woven into the core capture path,
it's surgery. The public product is forwarding-based email ingestion plus ATS capture and autofill —
which is well-trodden ground that existing tools occupy openly.

**The data is sensitive.** Resumes, work authorization status, salary expectations, sometimes dates
of birth and addresses. GDPR applies to any EU user; India's DPDP Act to domestic ones. Minimum
posture: encrypt resume blobs at rest, never log raw payloads, a real hard-delete path, and strip
anything from model prompts the task doesn't require.

**Chrome Web Store review will be slow.** `world: "MAIN"` injection plus broad host permissions
triggers manual review — weeks, not days. The single-purpose justification needs care.

### What not to build yet

Billing, teams, an admin panel, onboarding flows, a landing page. Each is about a week's work later
and pure distraction now. Whether this becomes a product is decided by whether it gets used daily
through a real job search and beats a spreadsheet — and that can only be learned by using it.

---

## 9. Build order

1. **Email ingestion + classifier + schema.** Works retroactively, so there's a populated database
   before any UI exists. Roughly a weekend, and about half the total value.
2. **Dashboard** — list, kanban by status, application detail with the full stitched thread.
3. **Extension: generic capture** — Greenhouse / Lever / Ashby URL patterns plus a manual
   "save this page" button.
4. **Platform interceptors** for LinkedIn and Indeed, behind flags.
5. **Question bank + autofill.**

Deliberately ordered so each step is independently useful, and so the extension is built *after*
there's evidence about what email alone fails to catch.

## 10. Stack

Verified against current tooling state in October 2026, not assumed.

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript throughout | Extension and server share types — the capture payload is the same shape on both sides |
| App | Next.js on Vercel | Dashboard and API in one deploy |
| Database | Postgres via Supabase | The core problem is relational (§4, §5). Supabase supplies the Firebase conveniences — auth, realtime, storage — without the data model that fights joins |
| ORM | Drizzle | Types inferred from the schema with no codegen step, readable checked-in SQL migrations, ~7kb for edge runtimes. The current default for greenfield Next.js + Postgres |
| Extension | **WXT** | See ADR-002 |
| Email ingest | Apps Script → Cloudflare Email Routing | See ADR-003 |
| Models | Claude Haiku 4.5 for classification, Opus-tier for tailoring | §7 |

### ADR-002: WXT for the extension, not Plasmo

**Decision:** build the extension with WXT.

**Why.** Plasmo is effectively in maintenance mode as of late 2025 — the framework still works, but it is not being actively developed, and migration posts from teams moving off it are now the common case. WXT is actively maintained, builds substantially faster, produces roughly half the bundle size, and has reliable HMR, which matters because extension development has a slow feedback loop already. It also treats frameworks other than React as first-class, which costs nothing here but removes a future constraint.

This reverses an earlier recommendation of Plasmo in this project's planning, which was based on its MV3 boilerplate being the best-known option. That was true a year ago.

### ADR-003: Apps Script first for ingestion, Cloudflare Email Routing second

**Decision:** phase 1 reads mail with a Google Apps Script running inside the user's own account. The forwarding architecture from ADR-001 is the second adapter behind the same interface, built when the project goes multi-user.

**Why.** ADR-001's reasoning about restricted scopes and CASA is about *distributing* an OAuth app. For a single user it doesn't apply: an Apps Script you own, bound to your own account, needs no verification — you authorize it yourself and click through an unverified-app warning once. A time-based trigger runs a Gmail search and POSTs matches to the API.

That means phase 1 needs **no domain, no DNS, no OAuth app, no inbound mail infrastructure at all.** It is the shortest path to a populated database, which is the whole point of putting ingestion first in the build order.

It does not scale past one user — distributing it would mean publishing a Workspace Add-on with its own review — which is exactly why ADR-001 remains the multi-user design. Both are ingestion adapters producing the same `raw_events` rows, so the switch is additive rather than a rewrite.

### Cloudflare Email Routing: two operational details

Confirmed for when ADR-001's path gets built:

- **Inbound is unlimited and free** on both Workers Free and Paid plans.
- **There is a hard limit of 200 addresses and 200 routing rules per account**, which would otherwise cap the product at 200 users. The way around it is a **catch-all route** to a single Email Worker that parses the recipient out of the message headers to recover the user token — one rule, unlimited users.
- **Email Workers count against normal Workers CPU limits**, and complex handlers can exceed them on the free plan. So the Worker stays thin: validate, write the raw message, enqueue. All parsing and classification happens downstream — which is the queue separation §8 calls for anyway.

---

## 11. Alternatives considered

Recorded because these are the approaches most "automate your job search" tutorials use, and the reasons for not choosing them are specific rather than general.

**Scraping job boards (Playwright, Firecrawl, Apify).** Solves *discovery* — finding listings. This project's problem is *tracking* what was already applied to, and that fact exists only in the user's private account state and inbox; no amount of scraping public job pages recovers it. Scraping becomes relevant only if a discovery module is added (§14), where those tools are the right choice.

**Firebase / Firestore.** The data model here is relational by nature: an application folds an event log into a derived status and joins to a company, a thread, a resume version and a JD snapshot (§4, §5). Firestore has no joins, so assembling an application means N+1 reads; per-document pricing punishes read-heavy dashboards; and fuzzy company matching is an awkward query shape. The result would be aggressive denormalization with hand-maintained consistency, which is how merge bugs become unrecoverable.

**n8n / Make for the pipeline.** A genuinely faster way to get email → parse → store running without writing a backend, and a reasonable way to validate that classification works on real mail before committing to code. Not chosen because entity resolution (§4) is awkward to express in a visual workflow and the logic isn't portable, but it is a legitimate shortcut rather than a wrong answer.

**Headless browser automation for capture.** Rejected for LinkedIn and Indeed specifically: both run aggressive bot detection, and automated traffic against them risks the user's account. An extension inside a real browsing session is a human browsing. The extension is also strictly better for this purpose — it rides the existing session passively instead of reproducing authentication.

**Auto-submitting applications.** See §6. Real account risk, and poor conversion because frictionless bulk applying is weak precisely because it is frictionless for everyone.

---

## 12. Resume tailoring via Agent Skills

The one place a model earns its cost rather than saving a few seconds of parsing.

Tailoring a resume against a JD is a packaged, reusable, versionable instruction set — which is what a Skill is. Two properties make this the right shape:

- **The output is a file, not text.** Agent Skills with code execution run in a container with `python-docx` and `pypdf` preinstalled, so the pipeline produces an actual `.docx` or PDF rather than handing back prose to reformat by hand.
- **It composes with stored state.** The JD snapshot (§5) and the resume version history are already in the database, so tailoring reads structured inputs instead of asking the user to paste anything.

Pipeline: JD snapshot + selected base resume → gap analysis against the JD's stated requirements → rewritten bullets with keyword coverage → rendered file → stored as a new `resume_versions` row linked to the application. The version link is what makes it useful later: when a recruiter replies, the exact document they received is known.

This is the paid-tier feature in §7's cost model.

---

## 13. The aggregated view

The question this answers: can this become a Codolio-shaped command center — one page aggregating
a candidate's whole footprint, with rich stats and history — rather than a list of applications?

Yes, and it is a better fit than the public version of the same idea.

### ADR-004: Aggregate privately; there is no public profile

**Decision:** the aggregated view is private to its owner. No public page, no shareable slug, no
anonymous read path.

**Why.** An earlier draft of this section proposed a public profile and split the data by
verifiability — credentials public, application history private — because a public page can only
carry claims a reader can independently check, and "247 applications, 4 interviews" is a
confession rather than a portfolio.

Private aggregation dissolves that whole problem. Your own data does not need to be verifiable to
you, and it does not need to be flattering: 247 applications and 4 interviews is precisely the
number you need to see, because it says the resume is the problem and not the interviewing. The
constraint that replaces verifiability is narrower and more useful:

> Every number on the page has to be one that would change a decision.

A count that only makes you feel something is noise. A conversion rate that tells you which stage
to work on is the product.

Three consequences worth stating, because they are all savings:

- **No RLS change.** §13's earlier draft needed anonymous read on an explicitly enumerated column
  set, in its own migration, with its own advisor run — the highest-risk change in the project,
  since getting it wrong leaks an application history. Private aggregation needs none of it. The
  existing owner-only policies are already correct.
- **No handle verification.** Nobody is claiming someone else's LeetCode stats to impress a reader.
  The user can type their own handle and be trusted about it.
- **Platform sync fragility stops being load-bearing.** A broken LeetCode parser means a stale
  number on your own dashboard, not a broken public page that someone is looking at right now.

### The hard part is not the charts, it is the silence

Email-derived capture has a specific bias, and it determines what the aggregated view can honestly
claim. Rejections, interview invites and recruiter outreach all arrive as mail, so they are
observed well. **Silence arrives as nothing.** It is the most common outcome in a job search and
the one with no event to key on.

This shows up as a concrete gap in what is already built: `ghosted` exists in the
`application_status` enum and in the dashboard's status list, but **nothing can set it.** There is
deliberately no `ghosted` event type — silence is not an event — so `status_for_event` has no
mapping for it and the status trigger, which only fires on event insert, can never reach it.

The fix is not to add an event or a cron job. **Ghosting is a derived predicate, not a stored
status:**

```sql
-- conceptually: no reply in N days while still in an early stage
current_status in ('applied', 'acknowledged')
  and now() - (select max(occurred_at) from events e
                where e.application_id = a.id) > interval 'N days'
```

Evaluated at read time, because it changes with the passage of time rather than with an event. A
stored column would need a scheduled job to stay true and would be wrong between runs — the same
reasoning as §5's rule that `current_status` is derived and never written directly. The threshold
belongs in user settings, not in the schema; two weeks is a reasonable default and nothing about
the design depends on the number.

This is also why the funnel has to be drawn from the event log rather than from `current_status`.
An application that was rejected after an interview contributed to the interview stage, and the
current status has forgotten that. The event log has not.

### What the aggregated view shows, and the decision each number changes

| View | Shows | Decision it changes |
|---|---|---|
| **Stage funnel** | Applied → acknowledged → screening → interview → offer, with conversion at each step, drawn from events not current status | Where to spend effort. Dying at *applied* is a resume and targeting problem; dying at *screening* is an interview problem. These have nothing to do with each other. |
| **Source breakdown** | Conversion by capture source, ATS and board — LinkedIn Easy Apply vs. direct vs. referral | Where to apply. 0 interviews from 80 Easy Applies against 2 from 3 referrals is a strategy, not a statistic. |
| **Response-time distribution** | Median days to first response, by company and by ATS | When to follow up, and when to write one off. Needs the ghosting predicate above. |
| **Activity heatmap** | Applications per day, Codolio's contribution-graph shape | Honest effort signal. Mostly useful for catching the weeks that quietly went to zero. |
| **Coding-profile progress** | Synced LeetCode / Codeforces / GitHub stats and history | Whether prep is keeping pace with applications. These belong on one page because they are one project, and the sync is read-only and private. |
| **Needs review** | Mail that matched no template and that the model declined to classify | Already built. The feedback loop that keeps everything above trustworthy. |

The last row is the one that makes the rest honest: every chart here is downstream of
classification, so an uninspected pile of unparsed mail silently biases all of them.

### Platform sync: what is actually available

Unchanged by the private framing, since the fragility is the same — only the stakes drop. Same
durability question as §3's ATS table: which of these is a contract and which is a scrape wearing
an API's clothes.

| Source | Mechanism | Durability |
|---|---|---|
| **GitHub** | Official REST + GraphQL API, documented, authenticated quota is generous | Contract. Safe to build on. |
| **Codeforces** | Official public API (`user.info`, `user.rating`), anonymous for public data | Documented and stable for years. |
| **LeetCode** | No official API. `leetcode.com/graphql` serves public profiles unauthenticated, and every wrapper in the ecosystem is built on it | **Undocumented endpoint, not a contract.** Treat it like a DOM selector: expect breakage, version the parser, keep the last good snapshot. |
| **CodeChef, GeeksforGeeks, HackerRank** | Public profile pages, no API | Scrape. Most fragile, least differentiating. Build last or never. |

Rate limits for the unofficial endpoints are secondhand from community wrappers, not published
policy — pace conservatively and back off on 429 rather than trusting a number.

**Snapshots, not live fetches.** Each sync writes an immutable row (platform, handle, fetched_at,
raw payload, parsed stats) instead of overwriting a current-stats column. The page renders from the
last good snapshot, so an upstream schema change degrades to a stale number rather than a broken
view; the history is itself the feature, since rating graphs and streaks need it; and keeping raw
payloads means a parser fix can replay, exactly as §5 requires for `raw_events`.

### What changes in what is already built

Nothing in ingestion, classification or entity resolution. The additions:

- **A ghosting predicate and a settings row to hold its threshold.** Smallest change, largest
  effect on the funnel's honesty.
- **Aggregate queries over the event log**, not over `current_status`, for the reason above.
- **New tables for the profile side:** `profile_links` (platform, handle), `platform_snapshots`
  (immutable, per above), and `profile_answers` — which generalizes `question_bank` to cover the
  stable facts forms ask for, not only per-application screening questions. That table is the
  overlap between this section and §6: the same stored answers that fill a form are the profile.
- **No new security surface.** Everything stays behind the existing owner-scoped policies.
  *(Wrong as written: the app bypasses RLS, and the pages had no access check. See ADR-008.)*

### Build order impact

Much cheaper than the public version, and it front-loads the useful part. The funnel, the source
breakdown and the ghosting predicate are queries over data phase 1 already collects — they need no
new ingestion at all, so they can land as soon as there is a populated database. The profile sync
is a separate, independent slice that can wait.

Ordering: ghosting predicate and funnel first, since they read existing data; then
`profile_answers` and autofill, which share a table; then platform sync.

**Built so far:** the ghosting predicate (`src/lib/insights.ts`, threshold on `users.ghost_after_days`,
default 14 days), the stage funnel, response-time distribution and conversion by source, all at
`/insights`. The list view resolves status through the same predicate so the two pages agree. The
funnel math is pure and unit-tested; the SQL that feeds it is verified to run against the live
schema but has not yet run against real data. Still open from this section: the activity heatmap,
`profile_answers`, and platform sync.

---

## 14. Job discovery: adopting parts of ai-job-search

[ai-job-search](https://github.com/ai-job-search-dev/ai-job-search) (MIT, ~68k stars, pushed
daily as of October 2026) is an AI job-application framework built on Claude Code: portal search
skills, posting ranking, LaTeX CV and cover-letter generation, interview prep, upskilling, and its
own tracker.

### ADR-005: Adopt its discovery and ranking, keep our tracking

> **Partly superseded by ADR-006 below.** The comparison and the caveats stand; the conclusion
> that the two systems join through the database does not.

**Decision:** take the portal search CLIs, the ranking step and the tailoring pipeline as a
reference. Do not adopt its tracker, its Gmail sync or its architecture. The two systems join
through this project's database, not by merging codebases.

**Why.** The two are built on opposite assumptions, and they overlap precisely where this project
is stronger while complementing it precisely where this project is empty.

| | ai-job-search | this project |
|---|---|---|
| **Execution model** | Interactive. A human runs a slash command inside Claude Code | Unattended. Hourly trigger, HTTP endpoint, database |
| **State** | `job_search_tracker.csv` plus files on disk | Postgres, append-only event log, derived status |
| **Tracking** | `/outcome` and `/gmail-sync`, driven by the user | Automatic ingestion, entity resolution, funnel |
| **Discovery** | Six portal search skills plus `/rank` | **Nothing. Explicitly out of scope** |
| **Tailoring** | LaTeX moderncv and a cover-letter class, working today | Designed in §12, not built |
| **Interview prep, upskilling** | Yes | No |

The execution-model row is the one that rules out merging. An interactive agent flow cannot simply
be folded into a cron-driven pipeline: the pipeline has no human to answer a prompt. Their
components are usable, but as processes this system invokes and whose output it stores — never as
in-process code.

**What to take, and why each one:**

1. **The portal search CLIs**, which is the substantial piece. §15 previously deferred discovery
   on the grounds that it meant a large scraping surface and that Firecrawl or Apify were the right
   tools. These are better than either: self-contained Bun CLIs with zero runtime dependencies, no
   authentication and no API key. `linkedin-search` is deliberately country-agnostic — the market
   is a `--location` argument — so it works outside its authors' market unchanged.
2. **`/rank`**, the step that decides which of sixty postings deserve an application. There is no
   equivalent here, and it is the natural consumer of discovery output.
3. **The tailoring pipeline as a reference for §12**, not as a replacement. See the note below.

**What not to take:** the CSV tracker and `/gmail-sync` would replace an append-only event log,
entity resolution and the funnel with a flat file — a straight downgrade. The Notion sync
duplicates the dashboard.

### What this changes

New tables, and the first data in this system that is not about an application you already made:

- **`job_postings`** — discovered postings: source portal, external id, URL, company, title,
  location, description snapshot, discovered_at, and a rank score with its reasoning. Deduplicated
  on (source, external_id).
- **A nullable link from `applications` to `job_postings`**, set when a discovered posting is
  actually applied to. That link is what finally makes the funnel complete: discovered → applied →
  acknowledged → … Discovery is the stage above `applied` that §13's funnel currently cannot see.

The profile side converges usefully. Their `/setup` builds a profile from your documents; §13's
`profile_answers` is the same data for autofill. One profile serves discovery ranking, autofill and
tailoring.

### Caveats, each of which is load-bearing

- **Four of the six portals are Denmark-specific** (Jobindex, Jobnet, Akademikernes Jobbank,
  Jobdanmark) and are useless outside that market. There is **no Naukri and no Indeed** skill. For
  an India-focused search the usable parts are `linkedin-search` and `freehire-search`, and a
  Naukri portal would have to be written against their `/add-portal` pattern.
- **LinkedIn's `jobs-guest` endpoints are public but automated access violates LinkedIn's terms**,
  as their own README states. At personal volume that is the same risk posture §1 already accepts.
  It is a hard blocker for §8's multi-user path, where it would become commercial bulk collection —
  so discovery must be treated as a single-user feature until a licensed source replaces it.
- **ATS parsing argues against LaTeX output.** Their CV pipeline produces a LaTeX PDF, which is
  typographically better and semantically worse: many ATS parse a `.docx` more reliably than a
  PDF built by a typesetter. §12's `.docx` plan stands; their pipeline is worth reading for its
  drafter-reviewer structure rather than copying for its output format.
- **It adds Bun and LaTeX to a stack that is currently only Node and TypeScript.** Real
  operational weight, and an argument for invoking the CLIs as subprocesses rather than taking on
  the whole framework.
- **MIT requires keeping the licence and attribution** on anything vendored.
- **This repository is public.** Their README warns that forks are public and recommends keeping
  personal data private. Profile documents and discovered postings must stay out of commits —
  `/data/` is already ignored for exactly this reason (§5).

### ADR-006: Build the interactive layer into this app, borrowing methodology not code

**Supersedes the integration half of ADR-005.** Its comparison table and caveats still hold; its
conclusion — join the two systems through the database and invoke their CLIs as subprocesses — does
not.

**Decision:** discovery, drafting, CV comparison and autofill become features of this Next app,
reimplemented in TypeScript against this schema. ai-job-search is read as a reference
implementation, not vendored or invoked.

**Why the reversal.** ADR-005 rested on an execution-model mismatch: theirs needs a human at a
prompt, ours runs on a trigger. The resolution is not to bridge the two but to give this app an
interactive layer of its own. The unattended pipeline keeps doing what it does — ingest mail,
derive status — and the interactive surfaces sit beside it. For a single-user tool, two tools with
one database is worse than one tool, because every piece of state that matters (the profile, the
resume versions, the JD snapshots, the question bank) is already here.

Reimplementing rather than invoking also avoids adding Bun, LaTeX and Python to a Node-only stack
for the sake of three files' worth of logic.

**Not an Artifact.** A published Artifact cannot reach Postgres or hold an API key, and both are
required. The interactive layer is server-rendered routes in this app.

**What is worth taking, in descending order of value:**

1. **The posting integrity gate** (`tools/posting_guard.py`). The most valuable single idea here,
   and it closes a gap that already exists: this system feeds untrusted text — email bodies today,
   JD snapshots from the extension already, drafting prompts next — straight into a model. Their
   gate strips invisible characters and hidden HTML, flags instruction-shaped lines, hidden links
   and mixed-script words, and **advises rather than blocks**, which is the right call: a posting
   with a stray zero-width character is far more often sloppy HTML than an attack, and refusing it
   would reject real jobs. One detail worth copying exactly — the archive keeps *counts, not
   excerpts*, so the stored record never becomes a second copy of the injection.
2. **The drafter-reviewer pattern.** One call drafts, a second critiques against the posting, the
   first revises. Cheap to implement, and it is the pass that removes the generic-LLM tone a
   single-shot draft always has. §12 should be built this way.
3. **The fit framework behind `/rank`** — five scored dimensions, deal-breakers that veto outright,
   expired postings marked rather than scored. This is the shape of the ranking step, and this
   project has no equivalent.
4. **The ATS parseability check** (`verify_pdf.py`). Extracts the text layer from the generated
   document and confirms the keywords survived. It is what makes §12's output format a measured
   decision rather than an assumption.
5. **`robots_check.py`'s discipline** — robots.txt enforced before each redirect target, no bypass
   flag. Worth matching in any scraper written here, and cheap.

**What not to take:** the portal CLIs as code (port the LinkedIn one's logic to Node instead of
adding Bun), the LaTeX templates (§12's `.docx` reasoning stands), and anything touching their
tracker.

### ADR-007: The system should push, and the queue should learn

Prompted by [job-hunter.work](https://job-hunter.work) ("Noa"), a daily AI headhunter for Israeli
tech roles: it searches career pages every day, scores each opening against the CV, presents a
shortlist to triage, and drafts a tailored CV and cover letter for approvals.

Most of it is what §14 already plans. Three things in it are not, and two of those are worth
copying.

**Decision 1: notifications, not just a dashboard.** Everything in this system is pull — the
numbers are correct and nobody looks at them. A tracker whose findings arrive only when visited
reports the quiet weeks after they happened. The digest is the mechanism that makes the ghosting
predicate (§13) useful rather than merely accurate: "three applications crossed into silence today"
is a thing to act on, and it is invisible unless something says it.

Channel: a Telegram bot. For a single user it is the cheapest possible push — one bot token, one
chat id, one HTTPS POST. No app-store presence, no web-push keys, no email deliverability, no
service worker. Email as a second adapter later if wanted.

Content follows §13's rule, which rules out most of what a digest usually contains. Only two things
qualify, because only two change a decision:

- **Applications that crossed into silence since the last digest** — follow up, or write it off.
  Computed by evaluating the ghosting predicate at two points in time and taking the difference,
  which is precisely "what became actionable today" rather than "what is currently quiet".
- **Events that landed since the last digest**, and **mail that failed to parse**, because an
  uninspected pile of unparsed mail silently biases every chart (§13).

No totals, no streaks, no "you applied to 4 jobs this week". Those describe; they do not prompt.

**A privacy note, since §13's whole posture is that this data stays private.** A digest naming
companies sends your application history to Telegram's servers. That is a real export, even to your
own chat, so it is opt-in by environment variable and `DIGEST_INCLUDE_NAMES=false` reduces the
message to counts. The default is to include names because a digest without them is not actionable,
but the choice is stated rather than assumed.

**Decision 2: the shortlist is stateful.** §14's discovery plan was to search, rank and show a
list — a function of the profile and nothing else, giving the same answer every day. Noa's
triage records *why* a role was passed, and the next day's list uses it.

That turns rejections into the only training signal in a job search that is both honest and free.
It costs one table (`posting_decisions`: posting, verdict of approved/passed/deferred, reason,
decided_at) and makes ranking a function of profile **plus every previous judgment**. Without it,
a ranker repeats the same bad suggestion indefinitely and the user learns to ignore the queue.

This supersedes §14's ranking sketch: ranking reads decision history, not just the profile.

**Decision 3: still no auto-submit.** Noa is rolling out applying on the user's behalf, hedged to
"only some companies' application systems". §6's reasoning is unchanged by someone else attempting
it: the account risk is borne by the user's LinkedIn or Workday account, and frictionless bulk
applying converts badly precisely because it is frictionless for everyone. Autofill still stops at
the submit button.

**Not applicable:** its scope (Israeli tech roles only) and its positioning. The mechanisms
transfer; the market does not.

**Build order.** The digest is first and unusually cheap: it reads what phase 1 already collects
and `src/lib/insights.ts` already computes, needs no migration and no new ingestion. The stateful
queue lands with discovery, which stays last for the reasons ADR-005 recorded.

### ADR-008: The pages sit behind one password

**Corrects ADR-004 and §13**, which said the data stays private and that "everything stays behind
the existing owner-scoped policies." The policies are correct, and they protect nothing the
dashboard reads. The app connects as the `postgres` role, which bypasses RLS, and the pages had no
access check of their own. Deployed to Vercel as SETUP.md step 5 suggests, the application list
would have been readable by anyone holding the URL. CV comparison stores CV text, which adds a
phone number and an address to what that would expose.

**Decision:** HTTP Basic auth in middleware, one password (`DASHBOARD_PASSWORD`), over every page
and the server actions posted to them. The `/api` routes keep their bearer secret, because their
callers (the Apps Script and the extension) cannot answer a Basic challenge. Production fails
closed: with no password set, pages return 503 instead of serving everything. `next dev` stays open,
so local setup gets no longer.

**Why not real auth.** Supabase Auth means a login page, a session, and mapping an auth user to
`users.id`, all to tell one person apart from nobody. Basic needs no table, no page and no cookie,
and the browser remembers it. Accounts become necessary when §8 does, and that is when to build
them.

### The interactive layer

Four surfaces, each reading state the pipeline already maintains:

| Surface | Does | Reads | New |
|---|---|---|---|
| **Discovery** | Search portals, dedupe, rank against the profile | `profile_answers` | `job_postings` |
| **Drafting** | Tailored CV and cover letter, drafter-reviewer, ATS check | `job_descriptions`, `resume_versions` | `drafts` |
| **Mail drafting** | Follow-ups, thank-yous, recruiter replies — composed *in the existing thread* | `events`, `raw_events` | — |
| **CV comparison** | Version-to-version diff, and CV-against-posting gap analysis | `resume_versions`, `job_descriptions` | `resume_versions.text` |
| **Digest** | Pushes what became actionable since yesterday (ADR-007) | `applications`, `events`, `raw_events` | — |

Mail drafting is the one place this project can do something ai-job-search structurally cannot: it
already holds the full stitched thread per application, so a follow-up is composed with the
conversation in context rather than from a tracker row. Drafts only — never sent automatically.

**Scope warning.** This roughly triples the project. Four features at once is how a personal tool
stalls, so they go in one at a time, each usable before the next starts:

1. ~~**Integrity gate.**~~ Built. Smallest, closes an existing gap, and everything downstream
   depends on it.
2. ~~**CV comparison.**~~ Built; see below. No scraping, no model-written artifacts. It did need
   one migration after all: `resume_versions` stored a label and a file reference, but no text.
3. **Drafting**, with the drafter-reviewer loop and the ATS check. This is §12 finally built.
4. **Autofill**, extending the extension that now exists — §6's question bank sourced from
   `profile_answers`.
5. **Discovery and ranking** last, because it is the only one that adds an ingestion surface and
   carries the legal constraint ADR-005 recorded.

### CV comparison, as built

Three pages under `/cv`: store versions (pasted text), diff two versions, and check one against a
posting, either pasted or captured by the extension.

**The diff compares logical lines, not physical ones.** CVs reach this system as text copied out
of a PDF, where a line break marks wherever the typesetter wrapped a bullet. Comparing those lines
would report a rewrapped bullet as a rewritten one. `src/lib/cvtext.ts` joins continuations back
on, drops bullet glyphs and folds ligatures before anything is compared. Within a changed region,
a removed and an added line that share at least half their words are paired and diffed word by
word. "Changed one verb" and "replaced the bullet" are different edits and read differently.
Versions are deduplicated on a hash of the logical lines. The same CV pasted twice, wrapped
differently, is one version, so "which one did I send?" never has two answers.

**The gap analysis is a lexicon, not a model.** The question it answers is narrower than "am I
qualified": would a keyword search for what this posting asks for find this CV? Recruiter search
and ATS ranking both match words, so a literal list answers that question exactly, for free, with an
auditable reason for every verdict. The semantic question, whether this experience amounts to what
they want, is a model's job. It arrives with drafting, which needs a model anyway.

Three verdicts per term, and the middle one is the finding:

- **Covered:** a search for the posting's word finds the CV's, after folding variants a search
  treats as the same (React.js and React, "unit tests" and "unit testing").
- **Worded differently:** the CV has the skill under another name. Postgres for PostgreSQL, k8s
  for Kubernetes, ML for machine learning. A recruiter reads these as the same; a filter does
  not. Fixing it costs nothing.
- **Missing:** not present under any name. Where the CV lists a substitute (GCP when the posting
  asks for AWS), the substitute is named, because that is a different conversation from having no
  cloud at all.

Postings are tiered by their own headings (Requirements, Nice to have, About us, Benefits), and
per-clause cues ("…is a plus") override the section, so a missing must-have and a missing bonus
are not reported as equally urgent. Words shaped like technology names that are not in the
lexicon are listed separately, with lower confidence. A missing lexicon entry therefore shows up as
a prompt to add one instead of going silently unseen.

The lexicon's ambiguity rules are the tested core: Go against "go above and beyond", C against
C++, C# and "Series C", R only inside a list, Excel and Swift only capitalized, and no bare
"spring", "security" or "apollo" at all.

**Not done.** File upload: paste only, which also means the text an ATS would extract from the
actual PDF is not checked yet. That is drafting's ATS check. Nothing records which version went to
which application: `resume_versions.tailored_for` exists and nothing sets it. The gap check runs
on demand and is not stored.

### Build order impact

Discovery is additive and sits before everything else in the funnel, but it is a new ingestion
surface rather than a query over existing data, so it costs more than §13's insights did.

Ordering: `job_postings` plus one portal adapter end to end (`linkedin-search`, since it is
country-agnostic) before any ranking, because a ranker with nothing to rank cannot be evaluated.
Then ranking, then a Naukri adapter, then tailoring.

---

## 15. Out of scope for now

**Job discovery.** No longer out of scope — see §14 and ADR-005. The reasoning that put it here
(large scraping surface, legal exposure, Firecrawl or Apify as the tools) is superseded by adopting
ai-job-search's portal CLIs, which carry a much smaller surface. The legal exposure point survives
intact, though: it is what confines discovery to single-user use.

**Everything in §8's "what not to build yet."**
