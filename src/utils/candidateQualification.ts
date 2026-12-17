import type {
  Candidate,
  CandidateAttachment,
  CandidateAttachmentLabel,
  CandidateDocRef,
  CandidateExperience,
  CandidateQualificationType,
} from '../types';

export type QualificationStepKey =
  | 'cv_attachment'
  | 'id_or_passport'
  | 'personal_and_comp'
  | 'work_history'
  | 'documents_ready';

export interface QualificationStepStatus {
  key: QualificationStepKey;
  label: string;
  passed: boolean;
  summary: string;
  missingDetails: string[];
}

export interface CandidateQualificationResult {
  allQualified: boolean;
  candidateType: CandidateQualificationType;
  completedCount: number;
  totalCount: number;
  steps: QualificationStepStatus[];
  missingSummaryText: string;
}

export type CandidateQualifiableInput = Partial<Candidate> & {
  attachments?: CandidateAttachment[];
  formatted_resume_doc?: CandidateDocRef;
  candidate_summary_doc?: CandidateDocRef;
  workHistoryCount?: number;
};

function hasText(val: unknown): boolean {
  return typeof val === 'string' && val.trim().length > 0;
}

function hasAttachmentLabel(
  attachments: CandidateAttachment[] | undefined,
  label: CandidateAttachmentLabel
): boolean {
  if (!Array.isArray(attachments)) return false;
  return attachments.some((att) => att && att.label === label && hasText(att.fileName));
}

export const SUBMISSION_LOCK_TOOLTIP =
  'Complete all 5 qualification steps to unlock submissions (CV parsed/attached, ID or Passport, contact & comp details, experience history, and Formatted CV + Candidate Summary).';

export function evaluateCandidateQualification(
  candidate: CandidateQualifiableInput,
  experienceEntriesOrCount?: CandidateExperience[] | number
): CandidateQualificationResult {
  const attachments = Array.isArray(candidate.attachments) ? candidate.attachments : [];

  // 1. Original CV uploaded / parsed OR labeled attachment
  const hasOriginalCvAtt = hasAttachmentLabel(attachments, 'Original CV');
  const cvPassed =
    Boolean(candidate.cv_parsed) ||
    hasOriginalCvAtt ||
    hasText(candidate.source_file_name);

  // 2. ID or Passport compliance (number field OR labeled attachment)
  const isNonSouthAfrican =
    hasText(candidate.citizenship) &&
    !String(candidate.citizenship).toLowerCase().includes('south africa');
  const hasIdAtt = hasAttachmentLabel(attachments, 'ID');
  const hasPassportAtt = hasAttachmentLabel(attachments, 'Passport');
  const hasIdNumber = hasText(candidate.id_number);
  const hasPassportNumber = hasText(candidate.passport_number);
  const idOrPassportPassed = isNonSouthAfrican
    ? hasPassportNumber || hasPassportAtt
    : hasIdNumber || hasPassportNumber || hasIdAtt || hasPassportAtt;

  const idMissingDetails: string[] = [];
  if (!idOrPassportPassed) {
    idMissingDetails.push(
      isNonSouthAfrican
        ? 'Add Passport number or Passport attachment for non-SA citizen'
        : 'Add SA ID / Passport number or labeled ID/Passport attachment'
    );
  }

  // 3. Personal, Contact & Compensation info (name, email, phone, location, notice, salary)
  const personalMissing: string[] = [];
  if (!hasText(candidate.full_name)) personalMissing.push('Full Name');
  if (!hasText(candidate.email)) personalMissing.push('Email');
  if (!hasText(candidate.mobile) && !hasText(candidate.phone)) personalMissing.push('Phone / Mobile');
  if (!hasText(candidate.city) && !hasText(candidate.current_location)) {
    personalMissing.push('City / Location');
  }
  if (!hasText(candidate.notice_period)) personalMissing.push('Notice Period');
  const hasSalary =
    typeof candidate.current_salary === 'number' &&
    Number.isFinite(candidate.current_salary) &&
    candidate.current_salary > 0;
  const hasExpectedSalary =
    typeof candidate.expected_salary === 'number' &&
    Number.isFinite(candidate.expected_salary) &&
    candidate.expected_salary > 0;
  const hasRate =
    typeof candidate.current_rate === 'number' &&
    Number.isFinite(candidate.current_rate) &&
    candidate.current_rate > 0;
  if (!hasSalary && !hasExpectedSalary && !hasRate) {
    personalMissing.push('Current Salary or Rate');
  }
  const personalPassed = personalMissing.length === 0;

  // 4. Experience history / skills in normalized `candidate_experience` table (or count fallback)
  const expCount =
    typeof experienceEntriesOrCount === 'number'
      ? experienceEntriesOrCount
      : Array.isArray(experienceEntriesOrCount)
        ? experienceEntriesOrCount.length
        : typeof candidate.workHistoryCount === 'number'
          ? candidate.workHistoryCount
          : 0;
  const skills = Array.isArray(candidate.skill_set) ? candidate.skill_set : [];
  const workHistoryMissing: string[] = [];
  if (expCount === 0 && !hasText(candidate.current_job_title) && !hasText(candidate.current_employer)) {
    workHistoryMissing.push('At least 1 candidate_experience entry');
  }
  if (skills.length === 0 && !hasText(candidate.top_technical_skills)) {
    workHistoryMissing.push('At least 1 skill');
  }
  const workHistoryPassed = workHistoryMissing.length === 0;

  // 5. Formatted CV AND Candidate Summary generated or attached
  const hasFormattedCv =
    Boolean(candidate.formatted_resume_generated) ||
    hasText(candidate.formatted_resume_doc?.fileName) ||
    hasAttachmentLabel(attachments, 'Formatted CV');
  const hasCandidateSummary =
    Boolean(candidate.candidate_summary_generated) ||
    hasText(candidate.candidate_summary_doc?.fileName) ||
    hasAttachmentLabel(attachments, 'Candidate Summary');
  const docsMissing: string[] = [];
  if (!hasFormattedCv) docsMissing.push('Formatted CV');
  if (!hasCandidateSummary) docsMissing.push('Candidate Summary');
  const docsPassed = docsMissing.length === 0;

  const steps: QualificationStepStatus[] = [
    {
      key: 'cv_attachment',
      label: 'Original CV',
      passed: cvPassed,
      summary: cvPassed ? 'Original CV parsed or attached' : 'Upload or parse Original CV',
      missingDetails: cvPassed ? [] : ['Original CV file or parsed flag'],
    },
    {
      key: 'id_or_passport',
      label: isNonSouthAfrican ? 'Passport' : 'ID / Passport',
      passed: idOrPassportPassed,
      summary: idOrPassportPassed
        ? 'Identity compliance recorded'
        : idMissingDetails[0] || 'ID or Passport required',
      missingDetails: idMissingDetails,
    },
    {
      key: 'personal_and_comp',
      label: 'Profile & Comp',
      passed: personalPassed,
      summary: personalPassed
        ? 'Contact, notice & salary verified'
        : `Missing: ${personalMissing.join(', ')}`,
      missingDetails: personalMissing,
    },
    {
      key: 'work_history',
      label: 'Experience',
      passed: workHistoryPassed,
      summary: workHistoryPassed
        ? `${expCount || 1} experience record(s) · ${skills.length || 1} skills`
        : `Missing: ${workHistoryMissing.join(', ')}`,
      missingDetails: workHistoryMissing,
    },
    {
      key: 'documents_ready',
      label: 'Formatted Docs',
      passed: docsPassed,
      summary: docsPassed
        ? 'Formatted CV & Candidate Summary ready'
        : `Missing: ${docsMissing.join(' & ')}`,
      missingDetails: docsMissing,
    },
  ];

  const completedCount = steps.filter((s) => s.passed).length;
  const allQualified = completedCount === steps.length;
  const missingSteps = steps.filter((s) => !s.passed);
  const missingSummaryText = allQualified
    ? 'All 5 qualification checks complete. Candidate is Qualified for client submission.'
    : `Unqualified (${completedCount}/5): ${missingSteps
        .map((s) => `${s.label} — ${s.missingDetails.join(', ')}`)
        .join(' | ')}`;

  return {
    allQualified,
    candidateType: allQualified ? 'Qualified' : 'Unqualified',
    completedCount,
    totalCount: steps.length,
    steps,
    missingSummaryText,
  };
}
