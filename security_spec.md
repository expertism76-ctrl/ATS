# Expertism ATS & CRM Security Specification

## 1. Data Invariants

1. **Ownership & Verified Identity**: Every `Candidate`, `Job`, `Client`, `Submission`, `EmailTemplate`, and `Activity` record is owned by an authenticated, email-verified user (`ownerId == request.auth.uid`), or accessed by the bootstrapped agency admin (`expertism76@gmail.com` with `email_verified == true` or an entry in `/admins/{uid}`).
2. **Immutable Provenance**: `ownerId` and `createdAt` (or `submittedAt` on `Submission`) cannot be modified after document creation. Timestamps must strictly equal `request.time`.
3. **Referential Integrity**: If a `Candidate` specifies a non-empty `assignedJobId`, that `Job` document must exist in `/jobs/{assignedJobId}`. Every `Job` must specify a valid `clientId` linked to `/clients/{clientId}` and a `jobType` (`Live Job` or `Lead`). Every `Submission` must link to existing `jobId` and `candidateId` documents.
4. **PII Protection**: Candidate and client contact fields (`email`, `whatsappPhone`, `secondPhone`, `idNumber`, `passportNumber`, `primaryContactEmail`, `primaryContactPhone`) are readable only by the document owner or verified admin—never via blanket `isSignedIn()` reads or unfiltered `list` queries. Uploaded PDFs on the Express server require Firebase ID token verification.
5. **Bounded Arrays & Strict Schemas**: Every string has explicit `.size()` limits, every array is bounded (`skills <= 30`, `workHistory <= 15`, `education <= 10`, `certifications <= 15`, `languages <= 10`, `requiredSkills <= 25`), and updates use action-based `affectedKeys().hasOnly(...)` allowlists.
6. **Terminal State Locking**: Once a `Candidate` reaches `stage == 'Archived'`, a `Job` reaches `status == 'Archived'`, or a `Client` reaches `pipelineStage == 'Inactive'`, non-admin updates are blocked.

## 2. The "Dirty Dozen" Attack Payloads

1. **Identity Spoofing on Create**: Creating a candidate with `ownerId: "victim-uid"` instead of `request.auth.uid`.
2. **Unverified Email Bypass**: Attempting any write with `request.auth.token.email_verified == false`.
3. **Spoofed Admin Claim**: Setting `request.auth.token.email == "expertism76@gmail.com"` with `email_verified: false` to bypass ownership.
4. **Shadow Field Injection**: Creating or updating a candidate with an extra ghost key `isAdminApproved: true`.
5. **Owner Reassignment**: Updating an existing client to set `ownerId: "attacker-uid"`.
6. **Timestamp Forgery**: Creating a candidate with a backdated client timestamp instead of `request.time`.
7. **ID Poisoning**: Writing to `/candidates/` with a 500-character or invalid-character document ID (`bad$id!`).
8. **Denial-of-Wallet Array Bloat**: Creating a candidate with 100 skills (`skills.size() > 30`) or a 50KB `fullName`.
9. **Orphaned Job Assignment**: Creating a candidate with `assignedJobId: "nonexistent-job-999"`.
10. **Terminal State Tampering**: A non-admin attempting to edit a candidate whose existing `stage == 'Archived'`.
11. **Unscoped List Scraping**: Executing a `list` query on `/candidates` or `/clients` without scoping `where('ownerId', '==', uid)`.
12. **PII Cross-Tenant Read**: Attempting `get` on another recruiter's `/candidates/{id}` document.
