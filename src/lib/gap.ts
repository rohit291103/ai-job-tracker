/**
 * CV-against-posting gap analysis (ARCHITECTURE.md ADR-006, CV comparison).
 *
 * Answers one question: which terms this posting asks for would a literal
 * keyword search fail to find in this CV? See skills.ts for why that question,
 * and why a lexicon answers it better than a model does.
 *
 * Three verdicts per term, because the middle one is the finding people miss:
 *
 * - covered: the CV uses the posting's own word for it.
 * - worded differently: the CV has the skill under another name — Postgres
 *   for PostgreSQL, k8s for Kubernetes, ML for machine learning. A human reads
 *   these as the same; a keyword filter does not.
 * - missing: not in the CV under any name.
 *
 * Postings are split into tiers by their own headings ("Requirements",
 * "Nice to have", "About us"), with per-clause cues ("…is a plus") overriding
 * the section, so a missing must-have and a missing bonus are not reported as
 * equally important.
 *
 * Pure and dependency-free.
 */

import { comparable, logicalLines } from "./cvtext";
import { SKILLS, type Skill, type SkillCategory } from "./skills";

export type Tier = "required" | "preferred" | "mentioned";
export type TermStatus = "covered" | "worded-differently" | "missing";

export type TermResult = {
  name: string;
  category: SkillCategory;
  tier: Tier;
  /** Times the posting mentions it. */
  jdCount: number;
  /** As the posting spells it, first occurrence of each. */
  jdForms: string[];
  status: TermStatus;
  /** As the CV spells it. Empty when missing. */
  cvForms: string[];
  /** The CV line it was found on, shortened. Null when missing. */
  evidence: string | null;
  /** Substitutes the CV does have, e.g. GCP when the posting asks for AWS. */
  related: string[];
};

export type OtherTerm = { term: string; count: number; tier: Tier };

export type GapReport = {
  terms: TermResult[];
  /**
   * Tech-shaped words in the posting's requirements that are neither in the
   * lexicon nor in the CV. Lower confidence: some are noise, and the rest
   * are lexicon entries worth adding.
   */
  otherTerms: OtherTerm[];
  summary: Record<Tier, { total: number; present: number; exact: number }>;
};

// ---------------------------------------------------------------------------
// Matching

type Matcher = { skill: Skill; re: RegExp };
type Hit = { skill: Skill; start: number; end: number; form: string };

function aliasPattern(alias: string): RegExp {
  const body = alias
    .split(/[\s-]+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))
    .join("[\\s-]*");
  // Boundaries exclude letters, digits, + and #, so Java does not match inside
  // JavaScript and C does not match inside C++. A preceding dot is excluded
  // too, so "js" inside "Node.js" is not read as JavaScript.
  return new RegExp(`(?<![\\p{L}\\p{N}+#.])${body}(?![\\p{L}\\p{N}+#])`, "giu");
}

const MATCHERS: readonly Matcher[] = SKILLS.flatMap((skill) => [
  ...skill.aliases.map((alias) => ({ skill, re: aliasPattern(alias) })),
  ...(skill.patterns ?? []).map((re) => ({ skill, re })),
]);

const BY_NAME = new Map(SKILLS.map((skill) => [skill.name, skill]));

/**
 * Every skill mention in a line. Where matches overlap the longest wins, so
 * "React Native" is not also React and "Google Cloud Platform" is not also
 * "Google Cloud" counted twice. One exception: an identical span may belong to
 * two skills, because some abbreviations name two at once (DSA is data
 * structures and algorithms).
 */
export function findSkills(line: string): Hit[] {
  const raw: Hit[] = [];
  for (const { skill, re } of MATCHERS) {
    for (const m of line.matchAll(re)) {
      raw.push({ skill, start: m.index, end: m.index + m[0].length, form: m[0] });
    }
  }
  raw.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);

  const taken: Hit[] = [];
  for (const hit of raw) {
    const free = taken.every(
      (t) =>
        hit.end <= t.start ||
        hit.start >= t.end ||
        (hit.start === t.start && hit.end === t.end && hit.skill !== t.skill),
    );
    if (free) taken.push(hit);
  }
  return taken.sort((a, b) => a.start - b.start);
}

/**
 * Folds spelling variants that no keyword search would treat as different:
 * React.js and React, "unit tests" and "unit testing", micro-services and
 * microservices. What survives the fold is a real difference in wording.
 */
export function formKey(form: string): string {
  let k = form.toLowerCase().replace(/[\s.\-/_]+/g, "");
  if (k.length > 4 && k.endsWith("js")) k = k.slice(0, -2);
  for (const suffix of ["ing", "es", "s", "e"]) {
    if (k.length > 4 && k.endsWith(suffix)) {
      k = k.slice(0, -suffix.length);
      break;
    }
  }
  return k;
}

// ---------------------------------------------------------------------------
// Posting structure

type Section = Tier | "ignore";

/** Checked in order: "preferred qualifications" must hit preferred before required. */
const HEADINGS: ReadonlyArray<[RegExp, Section]> = [
  [/^(?:preferred|nice[- ]to[- ]haves?|bonus|good[- ]to[- ]have|desir|extra credit|it(?:'s| is| would be) (?:great|nice)|plus(?:es)?\b|additional (?:skills|qualifications)|ideally)/i, "preferred"],
  [/^(?:benefits|perks|what we offer|compensation|salary|pay range|equal (?:opportunity|employment)|eeo|diversity|accommodation|privacy|how to apply|application process|our (?:values|culture)|why (?:join|work)|life at)/i, "ignore"],
  // "About <company>" is context; "About you" is a requirements heading in disguise.
  [/^(?:about (?!you\b|the role\b)[\w&.' ]+$|who we are|our (?:mission|story|company)|company overview)/i, "mentioned"],
  [/^(?:requirements?|(?:minimum|basic|required|key|essential) (?:qualifications|requirements|skills)|qualifications|must[- ]haves?|what you(?:'ll)? (?:need|bring)|what we(?:'re| are) looking for|you (?:have|bring|should have|might be a fit)|who you are|about you|skills|technical skills|experience|your (?:background|profile|skills)|eligibility)/i, "required"],
  [/^(?:responsibilities|key responsibilities|what you(?:'ll)? do|the role|about the role|role overview|your role|day[- ]to[- ]day|your impact|in this role|job description|the opportunity)/i, "mentioned"],
];

function headingOf(line: string): { section: Section; rest: string } | null {
  const stripped = line.replace(/^[#*_>\s]+/, "").replace(/[*_\s]+$/, "");
  const colon = stripped.indexOf(":");
  const label = (colon >= 0 ? stripped.slice(0, colon) : stripped).trim();
  const rest = colon >= 0 ? stripped.slice(colon + 1).trim() : "";

  // A heading is short. Without a colon it must also be very short, or a
  // bullet like "Nice to have experience with large Kafka clusters" would
  // switch the whole section.
  const words = label.split(/\s+/).length;
  if (label.length > 60 || words > (colon >= 0 ? 8 : 5)) return null;
  if (colon < 0 && /[.!?,]$/.test(label)) return null;

  for (const [re, section] of HEADINGS) {
    if (re.test(label)) return { section, rest };
  }
  return null;
}

const PREFERRED_CUE =
  /\b(?:preferred|nice[- ]to[- ]have|good[- ]to[- ]have|(?:is |are |would be |will be )?an? (?:big |huge |strong |definite )?(?:plus|bonus|advantage)|bonus points?|advantageous|desirable|ideally)\b/i;
const REQUIRED_CUE = /\b(?:required|must[- ]have|must be|must know|mandatory|essential|minimum of|at least \d)\b/i;

type Clause = { text: string; tier: Tier };

/** Splits a posting into clauses, each tagged with the tier it belongs to. */
export function tierPosting(jd: string): Clause[] {
  const clauses: Clause[] = [];
  let section: Section = "mentioned";

  for (const line of logicalLines(jd)) {
    const heading = headingOf(line);
    if (heading) {
      if (!heading.rest) {
        section = heading.section;
        continue;
      }
      // "Nice to have: Kafka, Redis" — the label tiers this line only.
      if (heading.section !== "ignore") pushClauses(clauses, heading.rest, heading.section);
      continue;
    }
    if (section === "ignore") continue;
    pushClauses(clauses, line, section);
  }
  return clauses;
}

function pushClauses(out: Clause[], line: string, section: Tier) {
  // Sentence boundaries only where followed by whitespace, so Node.js and
  // e.g. survive intact.
  for (const text of line.split(/(?<=[.;])\s+/)) {
    if (!text.trim()) continue;
    let tier: Tier = section;
    if (PREFERRED_CUE.test(text)) tier = "preferred";
    else if (section === "mentioned" && REQUIRED_CUE.test(text)) tier = "required";
    out.push({ text, tier });
  }
}

const TIER_RANK: Record<Tier, number> = { required: 0, preferred: 1, mentioned: 2 };
const STATUS_RANK: Record<TermStatus, number> = { missing: 0, "worded-differently": 1, covered: 2 };

// ---------------------------------------------------------------------------
// Unrecognized terms

const ACRONYM = /(?<![\p{L}\p{N}-])[A-Z][A-Z0-9]{1,6}(?:-[A-Z0-9]{2,6})*(?:s)?(?![\p{L}\p{N}-])/gu;
const INNER_CAPS = /(?<![\p{L}\p{N}])[A-Za-z][a-z0-9]*[A-Z][A-Za-z0-9]*(?![\p{L}\p{N}])/gu;
const DOTTED = /(?<![\p{L}\p{N}.])[A-Za-z][A-Za-z0-9]*\.(?:js|ts|io|ai|net)(?![\p{L}\p{N}])/gu;

/** Capitalized words that turn up in requirements sections and are never skills. */
const NOT_TERMS = new Set(
  (
    "US USA UK EU EEO EOE EEOC HR CEO CTO CFO COO VP SVP OK ID IT PM AM PST PT EST ET IST UTC GMT CET " +
    "BS BA MS MA BE ME BSc MSc PhD MBA CS CSE ECE EEE EE IIT NIT BTech MTech BCA MCA LGBTQ LGBTQIA " +
    "AND OR THE YOU WE OUR FAQ ETC INR USD EUR GBP LPA CTC WFH NA TBD ASAP FTE YOE NYC SF LA " +
    "Q1 Q2 Q3 Q4 FY ADA JD CV AI ML API APIs SDE SWE SDET B2B B2C SaaS PaaS IaaS MVP KPI KPIs OKR OKRs " +
    "LinkedIn GitHub YouTube iPhone PayPal McKinsey"
  ).split(" "),
);

function otherTermsIn(clauses: Clause[], cvText: string): OtherTerm[] {
  const cvLower = ` ${comparable(cvText)} `;
  const found = new Map<string, OtherTerm>();

  for (const { text, tier } of clauses) {
    if (tier === "mentioned") continue;
    // Skill spans are claimed first; then each shape claims its own, so a word
    // matching two shapes (SOX is both an acronym and inner-caps) counts once.
    const claimed: Array<{ start: number; end: number }> = findSkills(text);
    for (const re of [DOTTED, ACRONYM, INNER_CAPS]) {
      for (const m of text.matchAll(re)) {
        const term = m[0];
        const start = m.index;
        const end = start + term.length;
        if (claimed.some((c) => start < c.end && end > c.start)) continue;
        claimed.push({ start, end });
        if (NOT_TERMS.has(term)) continue;
        const singular = /[A-Z]s$/.test(term) ? term.slice(0, -1) : term;
        if (NOT_TERMS.has(singular)) continue;
        if (inText(cvLower, singular.toLowerCase())) continue;

        const prev = found.get(singular);
        if (prev) {
          prev.count += 1;
          if (TIER_RANK[tier] < TIER_RANK[prev.tier]) prev.tier = tier;
        } else {
          found.set(singular, { term: singular, count: 1, tier });
        }
      }
    }
  }

  return [...found.values()]
    .sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || b.count - a.count)
    .slice(0, 12);
}

/**
 * Whether a search for any of the posting's spellings would find one of the
 * CV's: the same word after folding variants, or the posting's word appearing
 * whole inside the CV's ("REST" inside "REST APIs"). Containment is one-way on
 * purpose — a CV saying "Go" is not found by a search for "Golang".
 */
function searchFinds(want: Map<string, string>, have: Map<string, string>): boolean {
  for (const [wantKey, wantForm] of want) {
    if (have.has(wantKey)) return true;
    for (const haveForm of have.values()) {
      if (inText(haveForm.toLowerCase(), wantForm.toLowerCase())) return true;
    }
  }
  return false;
}

function inText(haystack: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(haystack);
}

// ---------------------------------------------------------------------------

/** Centers a long line on the match, so the evidence shown is the relevant part. */
function excerpt(line: string, start: number, end: number, width = 160): string {
  if (line.length <= width) return line;
  const pad = Math.max(0, Math.floor((width - (end - start)) / 2));
  const from = Math.max(0, Math.min(start - pad, line.length - width));
  const to = Math.min(line.length, from + width);
  return `${from > 0 ? "…" : ""}${line.slice(from, to).trim()}${to < line.length ? "…" : ""}`;
}

export function analyzeGap(cvText: string, jdText: string): GapReport {
  // What the CV has, under which spellings, and where.
  const cv = new Map<string, { forms: Map<string, string>; evidence: string }>();
  for (const line of logicalLines(cvText)) {
    for (const hit of findSkills(line)) {
      let entry = cv.get(hit.skill.name);
      if (!entry) {
        entry = { forms: new Map(), evidence: excerpt(line, hit.start, hit.end) };
        cv.set(hit.skill.name, entry);
      }
      const key = formKey(hit.form);
      if (!entry.forms.has(key)) entry.forms.set(key, hit.form);
    }
  }

  // What the posting asks for, at what tier, under which spellings.
  const clauses = tierPosting(jdText);
  const jd = new Map<string, { tier: Tier; count: number; forms: Map<string, string> }>();
  for (const { text, tier } of clauses) {
    for (const hit of findSkills(text)) {
      let entry = jd.get(hit.skill.name);
      if (!entry) {
        entry = { tier, count: 0, forms: new Map() };
        jd.set(hit.skill.name, entry);
      }
      entry.count += 1;
      if (TIER_RANK[tier] < TIER_RANK[entry.tier]) entry.tier = tier;
      const key = formKey(hit.form);
      if (!entry.forms.has(key)) entry.forms.set(key, hit.form);
    }
  }

  const terms: TermResult[] = [];
  for (const [name, want] of jd) {
    const skill = BY_NAME.get(name)!;
    const have = cv.get(name);
    const exact = have ? searchFinds(want.forms, have.forms) : false;
    const status: TermStatus = !have ? "missing" : exact ? "covered" : "worded-differently";

    const related =
      status === "missing" && skill.family
        ? SKILLS.filter((o) => o.family === skill.family && o.name !== name && cv.has(o.name)).map(
            (o) => o.name,
          )
        : [];

    terms.push({
      name,
      category: skill.category,
      tier: want.tier,
      jdCount: want.count,
      jdForms: [...want.forms.values()],
      status,
      cvForms: have ? [...have.forms.values()] : [],
      evidence: have?.evidence ?? null,
      related,
    });
  }

  terms.sort(
    (a, b) =>
      TIER_RANK[a.tier] - TIER_RANK[b.tier] ||
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      b.jdCount - a.jdCount ||
      a.name.localeCompare(b.name),
  );

  const summary = {
    required: { total: 0, present: 0, exact: 0 },
    preferred: { total: 0, present: 0, exact: 0 },
    mentioned: { total: 0, present: 0, exact: 0 },
  };
  for (const t of terms) {
    const row = summary[t.tier];
    row.total += 1;
    if (t.status !== "missing") row.present += 1;
    if (t.status === "covered") row.exact += 1;
  }

  return { terms, otherTerms: otherTermsIn(clauses, cvText), summary };
}
