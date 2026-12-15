export type CandidateStage =
  | 'Sourced'
  | 'Screening'
  | 'Submitted'
  | 'Interviewing'
  | 'Offer'
  | 'Placed'
  | 'Archived';

export const CANDIDATE_STAGES: CandidateStage[] = [
  'Sourced',
  'Screening',
  'Submitted',
  'Interviewing',
  'Offer',
  'Placed',
  'Archived',
];

export type NoticePeriodOption =
  | ''
  | 'Immediately Available'
  | '2 Weeks'
  | '30 Days'
  | '1 Calendar Month';

export const NOTICE_PERIOD_OPTIONS: Exclude<NoticePeriodOption, ''>[] = [
  'Immediately Available',
  '2 Weeks',
  '30 Days',
  '1 Calendar Month',
];

export type SalaryFrequencyOption = '' | 'Per Month' | 'Per Hour';

export type CandidateType = 'Unqualified' | 'Qualified';

export type CandidateAttachmentLabel =
  | 'Original CV'
  | 'ID'
  | 'Passport'
  | 'Formatted CV'
  | 'Candidate Summary';

export const CANDIDATE_ATTACHMENT_LABELS: CandidateAttachmentLabel[] = [
  'Original CV',
  'ID',
  'Passport',
  'Formatted CV',
  'Candidate Summary',
];

export interface CandidateAttachment {
  id: string;
  label: CandidateAttachmentLabel;
  fileName: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export type CandidateDocumentSlot = 'formatted_resume' | 'candidate_summary';

export interface CandidateDocRef {
  fileName: string;
  url: string;
  sizeBytes: number;
  uploadedAt: string;
}

export const EMPTY_DOC_REF: CandidateDocRef = {
  fileName: '',
  url: '',
  sizeBytes: 0,
  uploadedAt: '',
};

export type JobType = 'Live Job' | 'Lead';
export type JobEmploymentType = 'Full-Time' | 'Contract' | 'Retained Search' | 'Fractional';
export type JobStatus = 'Open' | 'Interviewing' | 'Offer Pending' | 'Filled' | 'On Hold' | 'Archived';
export type JobPriority = 'Urgent' | 'High' | 'Normal';

export const JOB_STATUSES: JobStatus[] = [
  'Open',
  'Interviewing',
  'Offer Pending',
  'Filled',
  'On Hold',
  'Archived',
];

export type SubmissionStatus =
  | 'Submitted'
  | 'Shortlisted'
  | 'Interviewing'
  | 'Offer'
  | 'Placed'
  | 'Rejected'
  | 'Withdrawn';

export const SUBMISSION_STATUSES: SubmissionStatus[] = [
  'Submitted',
  'Shortlisted',
  'Interviewing',
  'Offer',
  'Placed',
  'Rejected',
  'Withdrawn',
];

export type ClientRelationshipType = 'Lead' | 'Customer';
export type ClientPipelineStage =
  | 'New Lead'
  | 'Discovery'
  | 'Proposal Sent'
  | 'Negotiation'
  | 'Active Client'
  | 'Retained'
  | 'Inactive';

export const CLIENT_STAGES: ClientPipelineStage[] = [
  'New Lead',
  'Discovery',
  'Proposal Sent',
  'Negotiation',
  'Active Client',
  'Retained',
  'Inactive',
];

export type ActivityEntityType = 'Candidate' | 'Client' | 'Contact' | 'Job' | 'Submission';
export type ActivityActionType =
  | 'CV Parsed'
  | 'Stage Updated'
  | 'Note Logged'
  | 'Client Call'
  | 'Lead Converted'
  | 'Resume Generated'
  | 'Job Created'
  | 'Document Uploaded'
  | 'Word Doc Exported'
  | 'Candidate Submitted'
  | 'Document Template Saved'
  | 'Contact Added'
  | 'Qualification Updated';

export interface WorkHistoryEntry {
  company: string;
  role: string;
  period: string;
  industry: string;
  highlights: string;
  anonymizedSummary: string;
}

export interface EducationEntry {
  institution: string;
  degree: string;
  year: string;
}

export interface Candidate {
  id: string;
  ownerId: string;
  candidateNumber: string;
  candidateType: CandidateType;
  fullName: string;
  currentTitle: string;
  email: string;
  whatsappPhone: string;
  secondPhone: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  suburb: string;
  city: string;
  state: string;
  location: string;
  citizenship: string;
  passportNumber: string;
  idNumber: string;
  dateOfBirth: string;
  noticePeriod: NoticePeriodOption;
  currentSalary: number;
  salaryFrequency: SalaryFrequencyOption;
  desiredCompensation: string;
  yearsExperience: number;
  summary: string;
  speculativePitch: string;
  skills: string[];
  workHistory: WorkHistoryEntry[];
  education: EducationEntry[];
  certifications: string[];
  languages: string[];
  sourceFileName: string;
  cvParsed: boolean;
  formattedResumeGenerated: boolean;
  candidateSummaryGenerated: boolean;
  attachments: CandidateAttachment[];
  stage: CandidateStage;
  assignedJobId: string;
  assignedClientName: string;
  recruiterNotes: string;
  formattedResumeDoc: CandidateDocRef;
  candidateSummaryDoc: CandidateDocRef;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Job {
  id: string;
  ownerId: string;
  title: string;
  jobType: JobType;
  clientId: string;
  clientName: string;
  department: string;
  location: string;
  employmentType: JobEmploymentType;
  compensationRange: string;
  feePercentage: number;
  status: JobStatus;
  priority: JobPriority;
  description: string;
  requiredSkills: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Client {
  id: string;
  ownerId: string;
  companyName: string;
  relationshipType: ClientRelationshipType;
  pipelineStage: ClientPipelineStage;
  industry: string;
  website: string;
  location: string;
  primaryContactName: string;
  primaryContactTitle: string;
  primaryContactEmail: string;
  primaryContactPhone: string;
  estimatedDealValue: number;
  feeTerms: string;
  nextFollowUp: string;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Contact {
  id: string;
  ownerId: string;
  clientId: string;
  clientName: string;
  fullName: string;
  jobTitle: string;
  department: string;
  email: string;
  phone: string;
  mobilePhone: string;
  linkedinUrl: string;
  isPrimary: boolean;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Submission {
  id: string;
  ownerId: string;
  jobId: string;
  jobTitle: string;
  jobType: JobType;
  clientId: string;
  clientName: string;
  candidateId: string;
  candidateName: string;
  candidateNumber: string;
  recipientEmail: string;
  emailTemplateId: string;
  emailSubject: string;
  emailBody: string;
  attachedDocType: CandidateDocumentSlot;
  attachedDocName: string;
  attachedDocUrl: string;
  status: SubmissionStatus;
  submittedAt?: unknown;
  updatedAt?: unknown;
}

export interface EmailTemplate {
  id: string;
  ownerId: string;
  name: string;
  targetJobType: JobType;
  isDefault: boolean;
  subject: string;
  body: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type DocumentSectionId =
  | 'recruiter_notes'
  | 'summary'
  | 'skills'
  | 'experience'
  | 'education'
  | 'certifications';

export const DOCUMENT_SECTION_IDS: DocumentSectionId[] = [
  'recruiter_notes',
  'summary',
  'skills',
  'experience',
  'education',
  'certifications',
];

export type DocumentLayoutStyle =
  | 'executive'
  | 'classic'
  | 'modern_split'
  | 'compact_brief';

export type DocumentFontFamily = 'sans' | 'serif' | 'editorial';
export type DocumentHeadingStyle = 'underline' | 'shaded_bar' | 'minimal_caps';
export type DocumentDensity = 'compact' | 'standard' | 'spacious';
export type DocumentSkillsLayout = 'inline_dots' | 'columns';
export type DocumentHeaderAlignment = 'left' | 'center';

export interface DocumentSectionTitles {
  recruiter_notes: string;
  summary: string;
  skills: string;
  experience: string;
  education: string;
  certifications: string;
}

export interface DocumentCustomizationConfig {
  documentType: CandidateDocumentSlot;
  layoutStyle: DocumentLayoutStyle;
  accentColor: string;
  fontFamily: DocumentFontFamily;
  headerAlignment: DocumentHeaderAlignment;
  sectionHeadingStyle: DocumentHeadingStyle;
  density: DocumentDensity;
  skillsLayout: DocumentSkillsLayout;
  agencyBrandName: string;
  agencySubtitle: string;
  footerText: string;
  confidentialityClause: string;
  includeAgencyHeader: boolean;
  includeFooter: boolean;
  includeContactDetails: boolean;
  includeLocation: boolean;
  includeIdAndCitizenship: boolean;
  includeSalaryAndNotice: boolean;
  useAnonymizedWorkHistory: boolean;
  includeSummarySection: boolean;
  includeSkillsSection: boolean;
  includeExperienceSection: boolean;
  includeEducation: boolean;
  includeCertificationsSection: boolean;
  includeRecruiterNotes: boolean;
  sectionOrder: DocumentSectionId[];
  sectionTitles: DocumentSectionTitles;
}

export interface DocumentTemplate extends DocumentCustomizationConfig {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  isDefault: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Activity {
  id: string;
  ownerId: string;
  entityType: ActivityEntityType;
  entityId: string;
  entityName: string;
  actionType: ActivityActionType;
  summary: string;
  createdAt?: unknown;
}

export const FIELD_LIMITS = {
  idMax: 128,
  candidateNumberMax: 40,
  nameMax: 120,
  companyMax: 140,
  emailMax: 160,
  phoneMax: 40,
  locationMax: 160,
  titleMax: 140,
  summaryMax: 3000,
  notesMax: 4000,
  descriptionMax: 5000,
  urlMax: 300,
  skillsMax: 30,
  workHistoryMax: 15,
  educationMax: 10,
  certificationsMax: 15,
  languagesMax: 10,
  requiredSkillsMax: 25,
} as const;
