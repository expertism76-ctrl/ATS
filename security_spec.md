# Security Specification — Expertism CRM & ATS (Relational Schema)

## Access Model
- **Single-Tenant Owner Isolation**: Every top-level collection (`clients`, `client_contacts`, `candidates`, `candidate_experience`, `candidate_education`, `jobs`, `applications`, `interviews`, `notes`, `emailTemplates`, `documentTemplates`, `activities`, `workspaceMeta`) is scoped to `ownerId == request.auth.uid` with verified email authentication (`request.auth.token.email_verified == true`).
- **Default Deny**: All unmatched paths (`/{document=**}`) deny reads and writes.

## Foreign-Key & Referential Integrity Rules
1. `client_contacts.client_id`: nullable (`string | null`). When non-null, `ownsClientAfter(client_id)` verifies the parent client exists (or is committed in the same batch) and belongs to `request.auth.uid`. Shared inbox emails are explicitly permitted (no uniqueness constraint).
2. `candidate_experience.candidate_id` & `candidate_education.candidate_id`: required FK referencing `candidates/{candidate_id}` owned by `request.auth.uid`.
3. `jobs.client_id`: required FK referencing `clients/{client_id}` owned by `request.auth.uid`; `jobs.hiring_manager_id` is nullable and checked via `ownsClientContactAfter(...)` when present.
4. `applications.job_id` & `applications.candidate_id`: required FKs referencing `jobs/{job_id}` and `candidates/{candidate_id}` owned by `request.auth.uid`.
5. `interviews.application_id`: required FK referencing `applications/{application_id}` owned by `request.auth.uid`.
6. `notes`: preserves legacy Zoho `'Note Id'`, `'Module'`, and `'Parent ID'`, plus nullable FKs `candidate_id`, `client_id`, `contact_id`, `job_id`, `interview_id` checked via `owns*After(...)` when non-null.
