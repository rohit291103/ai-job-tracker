-- Resume text, for CV comparison (ARCHITECTURE.md ADR-006).
--
-- resume_versions held a label and a file reference: enough to record which
-- document went to which application, not enough to compare two of them. CV
-- comparison reads the text, so the text is stored.
--
-- content_hash is taken over the logical lines (src/lib/cvtext.ts), not the
-- raw paste, so the same CV copied out of a PDF twice — wrapped differently
-- each time — is recognized as one version instead of stored as two.
--
-- Both columns stay nullable: a version can still be a file reference alone,
-- and the pair is all-or-nothing.

alter table resume_versions
  add column text text,
  add column content_hash text;

alter table resume_versions
  add constraint resume_versions_text_length
    check (text is null or char_length(text) between 1 and 100000);

alter table resume_versions
  add constraint resume_versions_hash_with_text
    check ((text is null) = (content_hash is null));

create unique index resume_versions_user_content
  on resume_versions (user_id, content_hash)
  where content_hash is not null;

comment on column resume_versions.text is
  'Plain text of this version, as pasted or extracted. What CV comparison reads. Contains personal details: never log it.';
comment on column resume_versions.content_hash is
  'SHA-256 over the logical lines (src/lib/cvtext.ts contentHash). Identical content under a new label is refused, not duplicated.';
