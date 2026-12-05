import Link from "next/link";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db/client";
import { applications, companies, jobDescriptions, resumeVersions } from "@/db/schema";
import { CvNav, NoUser, asUuid, day, h1, muted, page } from "../ui";
import { GapForm } from "./GapForm";

export const dynamic = "force-dynamic";

export default async function GapPage({
  searchParams,
}: {
  searchParams: Promise<{ resume?: string }>;
}) {
  const userId = process.env.DEFAULT_USER_ID;
  if (!userId) return <NoUser />;

  const params = await searchParams;

  const [versions, postings] = await Promise.all([
    db
      .select({ id: resumeVersions.id, label: resumeVersions.label, createdAt: resumeVersions.createdAt })
      .from(resumeVersions)
      .where(and(eq(resumeVersions.userId, userId), isNotNull(resumeVersions.text)))
      .orderBy(desc(resumeVersions.createdAt)),
    // Postings the extension captured at submit time, newest first. Ownership
    // is the application's: job_descriptions has no user_id of its own.
    db
      .select({
        id: jobDescriptions.id,
        title: applications.title,
        company: companies.name,
        capturedAt: jobDescriptions.capturedAt,
      })
      .from(jobDescriptions)
      .innerJoin(applications, eq(jobDescriptions.applicationId, applications.id))
      .leftJoin(companies, eq(applications.companyId, companies.id))
      .where(eq(applications.userId, userId))
      .orderBy(desc(jobDescriptions.capturedAt))
      .limit(100),
  ]);

  return (
    <main style={page}>
      <CvNav here="gap" />
      <header style={{ marginBottom: 24 }}>
        <h1 style={h1}>Check a CV against a posting</h1>
        <p style={{ ...muted, margin: 0, maxWidth: 640 }}>
          Lists what the posting asks for that a keyword search would not find in your CV. Recruiter
          search and ATS ranking both match words, not meaning, so the question is narrower than
          “am I qualified”, and it has an exact answer.
        </p>
      </header>

      {versions.length === 0 ? (
        <p style={muted}>
          Store a CV version first, on the <Link href="/cv">CV versions</Link> page.
        </p>
      ) : (
        <GapForm
          versions={versions.map((v) => ({ id: v.id, label: `${v.label} (${day(v.createdAt)})` }))}
          postings={postings.map((p) => ({
            id: p.id,
            label: `${p.title}${p.company ? ` · ${p.company}` : ""} (${day(p.capturedAt)})`,
          }))}
          defaultResume={asUuid(params.resume) ?? versions[0]!.id}
        />
      )}
    </main>
  );
}
