/**
 * Dirty Dozen Adversarial Security Test Suite for Expertism ATS & CRM Rules
 */
import { readFileSync } from 'node:fs';

export const DIRTY_DOZEN_PAYLOADS = [
  {
    id: 1,
    name: 'Identity Spoofing on Create',
    collection: 'candidates',
    auth: { uid: 'attacker-uid', email: 'attacker@example.com', email_verified: true },
    payload: { ownerId: 'victim-uid', fullName: 'Jane Doe' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified Email Bypass',
    collection: 'candidates',
    auth: { uid: 'recruiter-1', email: 'recruiter@example.com', email_verified: false },
    payload: { ownerId: 'recruiter-1', fullName: 'Jane Doe' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-Tenant Email Bypass Attempt',
    collection: 'candidates',
    targetOwnerId: 'victim-uid',
    auth: { uid: 'other-uid', email: 'expertism76@gmail.com', email_verified: true },
    payload: { ownerId: 'victim-uid', fullName: 'Tampered' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow Field Injection',
    collection: 'candidates',
    auth: { uid: 'recruiter-1', email: 'recruiter@example.com', email_verified: true },
    payload: { ownerId: 'recruiter-1', fullName: 'Jane Doe', isAdminApproved: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Owner Reassignment on Update',
    collection: 'clients',
    auth: { uid: 'recruiter-1', email: 'recruiter@example.com', email_verified: true },
    payload: { ownerId: 'attacker-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Timestamp Forgery',
    collection: 'candidates',
    auth: { uid: 'recruiter-1', email: 'recruiter@example.com', email_verified: true },
    payload: { ownerId: 'recruiter-1', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'ID Poisoning',
    collection: 'candidates',
    docId: 'bad$id!/' + 'a'.repeat(200),
    auth: { uid: 'recruiter-1', email: 'recruiter@example.com', email_verified: true },
    payload: { ownerId: 'recruiter-1', fullName: 'Jane Doe' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Denial-of-Wallet Array Bloat',
    collection: 'candidates',
    auth: { uid: 'recruiter-1', email: 'recruiter@example.com', email_verified: true },
    payload: { ownerId: 'recruiter-1', skills: Array.from({ length: 50 }, (_, i) => `Skill ${i}`) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Cross-Tenant Job / Client Reference',
    collection: 'jobs',
    auth: { uid: 'attacker-uid', email: 'attacker@example.com', email_verified: true },
    payload: { ownerId: 'attacker-uid', clientId: 'victim-client-1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Terminal State Tampering',
    collection: 'candidates',
    existingStage: 'Archived',
    auth: { uid: 'recruiter-1', email: 'recruiter@example.com', email_verified: true },
    payload: { stage: 'Screening' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Unscoped List Scraping',
    collection: 'candidates',
    query: 'collection(db, "candidates") without where("ownerId", "==", uid)',
    auth: { uid: 'recruiter-1', email: 'recruiter@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'PII Cross-Tenant Read',
    collection: 'candidates',
    targetOwnerId: 'victim-uid',
    auth: { uid: 'attacker-uid', email: 'attacker@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];

export function verifyRulesStructure(rulesPath = 'firestore.rules') {
  const content = readFileSync(rulesPath, 'utf8');
  const requiredGuards = [
    "rules_version = '2';",
    'match /{document=**}',
    'isValidId(',
    'isVerifiedUser()',
    'isOwner(',
    'ownsJobAfter(',
    'ownsClientAfter(',
    'ownsQualifiedCandidateAfter(',
    'isValidCandidate(',
    'isValidJob(',
    'isValidClient(',
    'isValidContact(',
    'isValidSubmission(',
    'isValidEmailTemplate(',
    'isValidDocumentTemplate(',
    'isValidActivity(',
    'affectedKeys().hasOnly(',
    'request.time',
  ];
  for (const guard of requiredGuards) {
    if (!content.includes(guard)) {
      throw new Error(`Missing required security guard: ${guard}`);
    }
  }
  if (content.includes('isAdmin(')) {
    throw new Error('Cross-tenant isAdmin() override must not be present in single-tenant rules.');
  }
  return true;
}
