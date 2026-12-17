# Expertism ATS & CRM Security Specification

## 1. Data Invariants

1. **Strict Single-Tenant Ownership & Verified Identity**: Every `Candidate`, `Job`, `Client`, `Contact`, `Submission`, `EmailTemplate`, `DocumentTemplate`, `WorkspaceMeta`, and `Activity` record is strictly isolated to its owning email-verified user (`ownerId == request.auth.uid` and `request.auth.token.email_verified == true`). No global admin override or cross-tenant read/write bypass exists.
2. **Immutable Provenance**: `ownerId` and `createdAt` (or `submittedAt` on `Submission`) cannot be modified after document creation. Timestamps must strictly equal `request.time`.
3. **Owner-Scoped Referential Integrity (`existsAfter` / `getAfter`)**:
   - If a `Candidate` specifies a non-empty `assignedJobId`, `/jobs/{assignedJobId}` must exist after the write and share `ownerId == request.auth.uid`.
   - Every `Job` and `Contact` must link to `/clients/{clientId}` owned by `request.auth.uid`.
   - Every `Submission` must link to `jobId`, `clientId`, and `candidateId` all owned by `request.auth.uid`, with `candidateType == 'Qualified'`.
4. **PII Protection**: Candidate and client contact fields (`email`, `whatsappPhone`, `secondPhone`, `idNumber`, `passportNumber`, `primaryContactEmail`, `primaryContactPhone`) are readable and listable only by the verified owner (`ownerId == request.auth.uid`)—never via blanket `isSignedIn()` reads or unscoped queries.
5. **Bounded Arrays & Strict Schemas**: Every string has explicit `.size()` limits, every array is bounded (`skills <= 30`, `workHistory <= 15`, `education <= 10`, `certifications <= 15`, `languages <= 10`, `requiredSkills <= 25`, `sectionOrder` exact enum list), and updates use action-based `affectedKeys().hasOnly(...)` allowlists.
6. **Terminal State Locking**: Once a `Candidate` reaches `stage == 'Archived'`, a `Job` reaches `status == 'Archived'`, or a `Client` reaches `pipelineStage == 'Inactive'`, updates are blocked. Activities are append-only (`allow update: if false`).

## 2. The "Dirty Dozen" Attack Payloads

1. **Identity Spoofing on Create**: Creating a candidate with `ownerId: "victim-uid"` instead of `request.auth.uid`.
2. **Unverified Email Bypass**: Attempting any read or write with `request.auth.token.email_verified == false`.
3. **Cross-Tenant Email Bypass**: Attempting to read or mutate another user's records using any privileged/bootstrapped email address.
4. **Shadow Field Injection**: Creating or updating a candidate with an extra ghost key `isAdminApproved: true`.
5. **Owner Reassignment**: Updating an existing client to set `ownerId: "attacker-uid"`.
6. **Timestamp Forgery**: Creating a candidate with a backdated client timestamp instead of `request.time`.
7. **ID Poisoning**: Writing to `/candidates/` with a 500-character or invalid-character document ID (`bad$id!`).
8. **Denial-of-Wallet Array Bloat**: Creating a candidate with 100 skills (`skills.size() > 30`) or a 50KB `fullName`.
9. **Cross-Tenant Job/Client Linking**: Creating a `Job`, `Contact`, or `Candidate` referencing another user's `clientId` or `jobId`.
10. **Terminal State Tampering**: Attempting to edit a candidate whose existing `stage == 'Archived'`.
11. **Unscoped List Scraping**: Executing a `list` query on `/candidates` or `/clients` without scoping `where('ownerId', '==', uid)`.
12. **PII Cross-Tenant Read**: Attempting `get` on another recruiter's `/candidates/{id}` document.
