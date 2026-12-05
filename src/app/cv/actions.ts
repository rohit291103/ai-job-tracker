"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { applications, companies, jobDescriptions, resumeVersions } from "@/db/schema";
import { cleanText, contentHash, logicalLines } from "@/lib/cvtext";
import { analyzeGap, type GapReport } from "@/lib/gap";
import { checkIntegrity } from "@/lib/integrity";
import { asUuid } from "./ui";

/** Same bound as the database check, so the error is a message rather than a 500. */
const MAX_TEXT = 100_000;

function userId(): string {
  const id = process.env.DEFAULT_USER_ID;
  if (!id) throw new Error("DEFAULT_USER_ID is not set");
  return id;
}

export async function addVersion(formData: FormData): Promise<void> {
  const owner = userId();
  const label = String(formData.get("label") ?? "").trim().slice(0, 80);
  const text = cleanText(String(formData.get("text") ?? "")).trim();

  if (!label) redirect("/cv?error=label");
  if (text.length > MAX_TEXT) redirect("/cv?error=long");
  if (logicalLines(text).length < 3) redirect("/cv?error=short");

  const hash = await contentHash(text);

  // Identical content under a new label is refused, and the existing version
  // named, so "which one did I send?" never has two answers.
  const [existing] = await db
    .select({ id: resumeVersions.id })
    .from(resumeVersions)
    .where(and(eq(resumeVersions.userId, owner), eq(resumeVersions.contentHash, hash)));
  if (existing) redirect(`/cv?duplicate=${existing.id}`);

  const [row] = await db
    .insert(resumeVersions)
    .values({ userId: owner, label, text, contentHash: hash })
    .onConflictDoNothing()
    .returning({ id: resumeVersions.id });

  revalidatePath("/cv");
  redirect(row ? `/cv?added=${row.id}` : "/cv?error=duplicate");
}

export async function deleteVersion(formData: FormData): Promise<void> {
  const id = asUuid(formData.get("id"));
  if (id) {
    await db
      .delete(resumeVersions)
      .where(and(eq(resumeVersions.id, id), eq(resumeVersions.userId, userId())));
  }
  revalidatePath("/cv");
  redirect("/cv");
}

export type GapState =
  | null
  | { ok: false; error: string }
  | {
      ok: true;
      resumeLabel: string;
      postingLabel: string;
      /** Null for a stored posting captured before the gate existed. */
      integrity: { clean: boolean; verdict: string } | null;
      report: GapReport;
    };

export async function checkPosting(_prev: GapState, formData: FormData): Promise<GapState> {
  const owner = userId();
  const resumeId = asUuid(formData.get("resumeId"));
  const postingId = asUuid(formData.get("postingId"));
  const pasted = String(formData.get("jdText") ?? "");

  if (!resumeId) return { ok: false, error: "Choose a CV version." };

  const [resume] = await db
    .select({ label: resumeVersions.label, text: resumeVersions.text })
    .from(resumeVersions)
    .where(and(eq(resumeVersions.id, resumeId), eq(resumeVersions.userId, owner)));
  if (!resume?.text) return { ok: false, error: "That CV version no longer exists." };

  if (postingId) {
    // job_descriptions has no user_id of its own; ownership is the application's.
    const [posting] = await db
      .select({
        text: jobDescriptions.text,
        integrity: jobDescriptions.integrity,
        title: applications.title,
        company: companies.name,
      })
      .from(jobDescriptions)
      .innerJoin(applications, eq(jobDescriptions.applicationId, applications.id))
      .leftJoin(companies, eq(applications.companyId, companies.id))
      .where(and(eq(jobDescriptions.id, postingId), eq(applications.userId, owner)));
    if (!posting) return { ok: false, error: "That posting no longer exists." };

    const stored = posting.integrity as { clean?: boolean; verdict?: string } | null;
    return {
      ok: true,
      resumeLabel: resume.label,
      postingLabel: `${posting.title}${posting.company ? ` · ${posting.company}` : ""}`,
      integrity:
        stored && typeof stored.clean === "boolean"
          ? { clean: stored.clean, verdict: stored.verdict ?? "" }
          : null,
      // Stored text was sanitized by the gate at capture time.
      report: analyzeGap(resume.text, posting.text),
    };
  }

  if (pasted.trim().length < 80) {
    return { ok: false, error: "Paste the posting, or pick one you've already applied to." };
  }
  if (pasted.length > MAX_TEXT) return { ok: false, error: "That posting is too long to check." };

  // No model reads this text, so an injection attempt cannot act here. The gate
  // still runs, for two reasons: a zero-width character inside a word (Kuber|netes)
  // would defeat matching, and hidden keyword-stuffing in a posting is
  // itself worth knowing about.
  const integrity = checkIntegrity(pasted);
  return {
    ok: true,
    resumeLabel: resume.label,
    postingLabel: "Pasted posting",
    integrity: { clean: integrity.clean, verdict: integrity.verdict },
    report: analyzeGap(resume.text, integrity.sanitized),
  };
}
