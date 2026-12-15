import type {
  Candidate,
  CandidateAttachment,
  CandidateAttachmentLabel,
  CandidateDocRef,
  CandidateType,
} from '../types';

export type QualificationStepKey =
  | 'original_cv'
  | 'qna'
  | 'id_doc'
  | 'formatted_resume'
  | 'candidate_summary';

export interface QualificationStepStatus {
  key: QualificationStepKey;
  label: string;
  passed: boolean;
  summary: string;
  missingDetails: string[];
}

export interface CandidateQualificationEvaluation {
  steps: QualificationStepStatus[];
  completedCount: number;
  totalCount: number;
  allQualified: boolean;
  candidateType: CandidateType;
  missingSummaryText: string;
}

export const SUBMISSION_LOCK_TOOLTIP =
  'All 5 qualification requirements (Original CV, QnA, ID, Formatted Resume, Candidate Summary) must be completed before submitting to a client or lead.';

export type CandidateQualifiableInput = Partial<
  Pick<
    Candidate,
    | 'fullName'
    | 'currentTitle'
    | 'email'
    | 'whatsappPhone'
    | 'suburb'
    | 'city'
    | 'state'
    | 'location'
    | 'citizenship'
    | 'idNumber'
    | 'passportNumber'
    | 'noticePeriod'
    | 'currentSalary'
    | 'salaryFrequency'
    | 'yearsExperience'
    | 'summary'
    | 'skills'
    | 'workHistory'
    | 'sourceFileName'
    | 'cvParsed'
    | 'formattedResumeGenerated'
    | 'candidateSummaryGenerated'
    | 'attachments'
    | 'formattedResumeDoc'
    | 'candidateSummaryDoc'
  >
>;

function hasText(val: unknown): boolean {
  return typeof val === 'string' && val.trim().length > 0;
}

function hasAttachmentWithLabel(
  attachments: CandidateAttachment[] | undefined,
  labels: CandidateAttachmentLabel[]
): boolean {
  if (!Array.isArray(attachments)) return false;
  return attachments.some((att) => labels.includes(att.label) && hasText(att.fileName));
}

export function evaluateCandidateQualification(
  candidate: CandidateQualifiableInput
): CandidateQualificationEvaluation {
  const attachments = Array.isArray(candidate.attachments) ? candidate.attachments : [];

  // 1. Original CV: CV uploaded or parsed AND attachment labeled "Original CV"
  const hasParsedOrUploadedCv = Boolean(candidate.cvParsed || hasText(candidate.sourceFileName));
  const hasOriginalCvAttachment = hasAttachmentWithLabel(attachments, ['Original CV']);
  const originalCvMissing: string[] = [];
  if (!hasParsedOrUploadedCv) {
    originalCvMissing.push('Upload or parse a CV');
  }
  if (!hasOriginalCvAttachment) {
    originalCvMissing.push('Attach a file labeled "Original CV"');
  }
  const originalCvPassed = hasParsedOrUploadedCv && hasOriginalCvAttachment;

  // 2. QnA: All required profile/QnA fields populated
  const missingQna: string[] = [];
  if (!hasText(candidate.fullName) || candidate.fullName?.trim() === 'Unnamed Candidate') {
    missingQna.push('Full Name');
  }
  if (!hasText(candidate.currentTitle)) missingQna.push('Current Job Title');
  if (!hasText(candidate.email)) missingQna.push('Email Address');
  if (!hasText(candidate.whatsappPhone)) missingQna.push('WhatsApp / Mobile Phone');
  if (!hasText(candidate.location) && !hasText(candidate.city) && !hasText(candidate.suburb) && !hasText(candidate.state)) {
    missingQna.push('Location (Suburb/City/State)');
  }
  if (!hasText(candidate.citizenship)) missingQna.push('Citizenship');
  if (!hasText(candidate.noticePeriod)) missingQna.push('Notice Period');
  if (!(Number(candidate.currentSalary) > 0) || !hasText(candidate.salaryFrequency)) {
    missingQna.push('Current Salary & Frequency');
  }
  if (!(Number(candidate.yearsExperience) > 0)) missingQna.push('Years Experience');
  if (!hasText(candidate.summary)) missingQna.push('Executive Summary');
  if (!Array.isArray(candidate.skills) || candidate.skills.filter((s) => hasText(s)).length === 0) {
    missingQna.push('Skills');
  }
  if (!Array.isArray(candidate.workHistory) || candidate.workHistory.length === 0) {
    missingQna.push('Work History');
  }
  const qnaPassed = missingQna.length === 0;

  // 3. ID: ID or Passport field contains data AND attachment labeled "ID" or "Passport"
  const hasIdValue = hasText(candidate.idNumber) || hasText(candidate.passportNumber);
  const hasIdAttachment = hasAttachmentWithLabel(attachments, ['ID', 'Passport']);
  const idMissing: string[] = [];
  if (!hasIdValue) {
    idMissing.push('Populate ID Number or Passport Number');
  }
  if (!hasIdAttachment) {
    idMissing.push('Upload attachment labeled "ID" or "Passport"');
  }
  const idPassed = hasIdValue && hasIdAttachment;

  // 4. Formatted Resume: System generated formatted resume from DB record AND attachment labeled "Formatted CV"
  const hasGeneratedResume = Boolean(candidate.formattedResumeGenerated);
  const hasFormattedCvAttachment = hasAttachmentWithLabel(attachments, ['Formatted CV']);
  const formattedResumeMissing: string[] = [];
  if (!hasGeneratedResume) {
    formattedResumeMissing.push('Generate Formatted Resume from candidate DB record');
  }
  if (!hasFormattedCvAttachment) {
    formattedResumeMissing.push('Save attachment labeled "Formatted CV"');
  }
  const formattedResumePassed = hasGeneratedResume && hasFormattedCvAttachment;

  // 5. Candidate Summary: System generated candidate summary using template AND attachment labeled "Candidate Summary"
  const hasGeneratedSummary = Boolean(candidate.candidateSummaryGenerated);
  const hasSummaryAttachment = hasAttachmentWithLabel(attachments, ['Candidate Summary']);
  const candidateSummaryMissing: string[] = [];
  if (!hasGeneratedSummary) {
    candidateSummaryMissing.push('Generate Candidate Summary using template');
  }
  if (!hasSummaryAttachment) {
    candidateSummaryMissing.push('Save attachment labeled "Candidate Summary"');
  }
  const candidateSummaryPassed = hasGeneratedSummary && hasSummaryAttachment;

  const steps: QualificationStepStatus[] = [
    {
      key: 'original_cv',
      label: 'Original CV',
      passed: originalCvPassed,
      summary: originalCvPassed
        ? 'CV uploaded/parsed and "Original CV" attachment saved'
        : originalCvMissing.join(' · '),
      missingDetails: originalCvMissing,
    },
    {
      key: 'qna',
      label: 'QnA',
      passed: qnaPassed,
      summary: qnaPassed
        ? 'All 12 required profile/QnA fields populated'
        : `Missing ${missingQna.length} field${missingQna.length === 1 ? '' : 's'}: ${missingQna.join(', ')}`,
      missingDetails: missingQna,
    },
    {
      key: 'id_doc',
      label: 'ID',
      passed: idPassed,
      summary: idPassed
        ? 'ID/Passport number populated and attachment verified'
        : idMissing.join(' · '),
      missingDetails: idMissing,
    },
    {
      key: 'formatted_resume',
      label: 'Formatted Resume',
      passed: formattedResumePassed,
      summary: formattedResumePassed
        ? 'System-generated Formatted Resume and "Formatted CV" attachment saved'
        : formattedResumeMissing.join(' · '),
      missingDetails: formattedResumeMissing,
    },
    {
      key: 'candidate_summary',
      label: 'Candidate Summary',
      passed: candidateSummaryPassed,
      summary: candidateSummaryPassed
        ? 'Template-generated Candidate Summary and "Candidate Summary" attachment saved'
        : candidateSummaryMissing.join(' · '),
      missingDetails: candidateSummaryMissing,
    },
  ];

  const completedCount = steps.filter((s) => s.passed).length;
  const allQualified = completedCount === steps.length;
  const incompleteLabels = steps.filter((s) => !s.passed).map((s) => s.label);

  return {
    steps,
    completedCount,
    totalCount: steps.length,
    allQualified,
    candidateType: allQualified ? 'Qualified' : 'Unqualified',
    missingSummaryText: allQualified
      ? 'All 5 qualification requirements completed.'
      : `Incomplete (${completedCount}/5): ${incompleteLabels.join(', ')}`,
  };
}

/**
 * Keeps the dedicated PDF slot reference synced when an attachment labeled
 * "Formatted CV" or "Candidate Summary" is added or removed.
 */
export function attachmentToDocRef(att: CandidateAttachment | undefined): CandidateDocRef {
  if (!att || !att.fileName) {
    return { fileName: '', url: '', sizeBytes: 0, uploadedAt: '' };
  }
  return {
    fileName: att.fileName,
    url: att.url,
    sizeBytes: att.sizeBytes,
    uploadedAt: att.uploadedAt,
  };
}
