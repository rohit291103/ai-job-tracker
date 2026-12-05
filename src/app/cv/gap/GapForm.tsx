"use client";

import { useActionState, useState } from "react";
import type { TermResult, Tier } from "@/lib/gap";
import { checkPosting, type GapState } from "../actions";
import { Banner, Section, cell, muted, visuallyHidden } from "../ui";

type Option = { id: string; label: string };

export function GapForm({
  versions,
  postings,
  defaultResume,
}: {
  versions: Option[];
  postings: Option[];
  defaultResume: string;
}) {
  const [state, action, pending] = useActionState<GapState, FormData>(checkPosting, null);
  const [postingId, setPostingId] = useState("");

  return (
    <>
      <form action={action} style={{ display: "grid", gap: 12, marginBottom: 32 }}>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <label style={{ display: "grid", gap: 4 }}>
            <span style={{ fontSize: 13 }}>CV version</span>
            <select name="resumeId" defaultValue={defaultResume}>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: "grid", gap: 4, minWidth: 0, flex: "1 1 260px" }}>
            <span style={{ fontSize: 13 }}>Posting</span>
            <select name="postingId" value={postingId} onChange={(e) => setPostingId(e.target.value)}>
              <option value="">Paste one below</option>
              {postings.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {postingId === "" && (
          <label style={{ display: "grid", gap: 4 }}>
            <span style={{ fontSize: 13 }}>Posting text</span>
            <textarea
              name="jdText"
              spellCheck={false}
              placeholder="Paste the whole posting, headings included. “Requirements” and “Nice to have” are how required and preferred are told apart."
            />
          </label>
        )}

        <div>
          <button type="submit" disabled={pending}>
            {pending ? "Checking…" : "Check"}
          </button>
        </div>
      </form>

      <div aria-live="polite">
        {state?.ok === false && <Banner tone="warn">{state.error}</Banner>}
        {state?.ok && <Report state={state} />}
      </div>
    </>
  );
}

const TIER_LABEL: Record<Tier, string> = {
  required: "Required",
  preferred: "Preferred",
  mentioned: "Mentioned",
};

function Report({ state }: { state: Extract<GapState, { ok: true }> }) {
  const { report, integrity } = state;
  const missing = report.terms.filter((t) => t.status === "missing");
  const reworded = report.terms.filter((t) => t.status === "worded-differently");
  const covered = report.terms.filter((t) => t.status === "covered");

  if (report.terms.length === 0) {
    return (
      <Banner tone="warn">
        No recognized skills in this posting. Either it is not a technical role, or its terms are
        outside the skills list in <code>src/lib/skills.ts</code>
        {report.otherTerms.length > 0 &&
          `. Unrecognized terms it uses: ${report.otherTerms.map((o) => o.term).join(", ")}`}
        .
      </Banner>
    );
  }

  return (
    <>
      <h2 style={{ fontSize: 15, margin: "0 0 4px" }}>
        {state.resumeLabel} <span style={muted}>against</span> {state.postingLabel}
      </h2>

      <div style={{ display: "flex", gap: 32, flexWrap: "wrap", margin: "12px 0 28px" }}>
        {(["required", "preferred"] as const).map((tier) => {
          const s = report.summary[tier];
          if (s.total === 0) return null;
          return (
            <div key={tier}>
              <div style={{ ...muted, fontSize: 12 }}>{TIER_LABEL[tier]}, found</div>
              <div style={{ fontSize: 22, letterSpacing: "-0.02em" }}>
                {s.present} of {s.total}
              </div>
              {s.present > s.exact && (
                <div style={{ ...muted, fontSize: 12 }}>
                  {s.present - s.exact} under a different name
                </div>
              )}
            </div>
          );
        })}
      </div>

      {integrity && !integrity.clean && (
        <Banner tone="warn">
          <strong>Integrity: </strong>
          {integrity.verdict} Matching ran on the cleaned text.
        </Banner>
      )}

      {missing.length > 0 && (
        <Section
          title="Not in your CV under any name"
          note="Missing is not an instruction to add. Add a term only where it is true. Where it isn't, a missing requirement tells you how far this posting is from you, which is worth knowing before spending an evening on the application."
        >
          <TermTable
            terms={missing}
            columns={["Term", "Tier", "In posting", "You have instead"]}
            row={(t) => [
              <strong key="n">{t.jdForms[0] ?? t.name}</strong>,
              TIER_LABEL[t.tier],
              `${t.jdCount}×`,
              t.related.length > 0 ? t.related.join(", ") : <span style={muted}>—</span>,
            ]}
          />
        </Section>
      )}

      {reworded.length > 0 && (
        <Section
          title="In your CV under a different name"
          note="A recruiter reads these as the same thing. A keyword search does not. The usual fix costs nothing: use the posting's word, or both (“Kubernetes (k8s)”)."
        >
          <TermTable
            terms={reworded}
            columns={["Posting says", "Your CV says", "Tier", "Where"]}
            row={(t) => [
              <strong key="n">{t.jdForms.join(", ")}</strong>,
              t.cvForms.join(", "),
              TIER_LABEL[t.tier],
              <span key="e" style={{ ...muted, fontSize: 13 }}>
                {t.evidence}
              </span>,
            ]}
          />
        </Section>
      )}

      {covered.length > 0 && (
        <Section title={`Found as written (${covered.length})`}>
          <details>
            <summary style={{ ...muted, fontSize: 13 }}>Show where each one appears</summary>
            <div style={{ marginTop: 10 }}>
              <TermTable
                terms={covered}
                columns={["Term", "Tier", "Where"]}
                row={(t) => [
                  t.jdForms[0] ?? t.name,
                  TIER_LABEL[t.tier],
                  <span key="e" style={{ ...muted, fontSize: 13 }}>
                    {t.evidence}
                  </span>,
                ]}
              />
            </div>
          </details>
        </Section>
      )}

      {report.otherTerms.length > 0 && (
        <Section
          title="Other terms in the requirements"
          note="Words shaped like technology names that are not in the skills list and not in your CV. Some are noise. The rest are worth a look, and worth adding to src/lib/skills.ts."
        >
          <p style={{ margin: 0 }}>
            {report.otherTerms.map((o, i) => (
              <span key={o.term}>
                {i > 0 && <span style={muted}> · </span>}
                {o.term}
                {o.tier === "preferred" && <span style={muted}> (preferred)</span>}
              </span>
            ))}
          </p>
        </Section>
      )}
    </>
  );
}

function TermTable({
  terms,
  columns,
  row,
}: {
  terms: TermResult[];
  columns: string[];
  row: (t: TermResult) => React.ReactNode[];
}) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
        <caption style={visuallyHidden}>{columns.join(", ")}</caption>
        <thead>
          <tr style={{ textAlign: "left", ...muted }}>
            {columns.map((c) => (
              <th key={c} style={{ ...cell, fontWeight: 500, whiteSpace: "nowrap" }}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {terms.map((t) => (
            <tr key={t.name}>
              {row(t).map((content, i) => (
                <td key={i} style={cell}>
                  {content}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
