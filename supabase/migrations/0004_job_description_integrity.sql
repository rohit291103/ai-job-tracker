-- Integrity verdict on captured job descriptions (ARCHITECTURE.md ADR-006).
--
-- Stores counts and a verdict, never the flagged excerpts: a record of an
-- injection attempt must not become a second copy of it. The raw capture is
-- still in raw_events, so a replay can always re-derive the detail.
--
-- The text in job_descriptions is the SANITIZED text — invisible characters and
-- bidi overrides removed — because that column is what feeds model calls.

alter table job_descriptions
  add column integrity jsonb;

comment on column job_descriptions.integrity is
  'Integrity gate verdict: {clean, verdict, findings:[{kind,count}]}. Counts only, never excerpts. Null for descriptions captured before the gate existed.';

create index job_descriptions_flagged
  on job_descriptions (application_id)
  where integrity is not null and (integrity ->> 'clean') = 'false';
