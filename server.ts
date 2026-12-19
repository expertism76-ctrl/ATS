import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer, { MulterError } from 'multer';
import mammoth from 'mammoth';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import {
  generateCandidateDocxBuffer,
  generateSimpleCandidatePdfBuffer,
  type DocCandidateInput,
  type DocumentCustomization,
  type DocumentKind,
} from './server/documentGenerators';

const PORT = 3000;
const isProduction = process.env.NODE_ENV === 'production';
const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');

// Initialize server-side Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

interface FirebaseAppletConfig {
  projectId?: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
}

let firebaseConfig: FirebaseAppletConfig = {};
try {
  const rawConfig = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
  firebaseConfig = JSON.parse(rawConfig) as FirebaseAppletConfig;
} catch {
  firebaseConfig = {};
}

const VALID_NOTICE_PERIODS = [
  'Immediately Available',
  '2 Weeks',
  '30 Days',
  '1 Calendar Month',
] as const;

const VALID_SALARY_FREQUENCIES = ['Per Month', 'Per Hour'] as const;

interface ParsedWorkEntry {
  company: string;
  role: string;
  period: string;
  industry: string;
  highlights: string;
  anonymizedSummary: string;
}

interface ParsedEducationEntry {
  institution: string;
  degree: string;
  year: string;
}

export interface ParsedCandidatePayload {
  candidateNumber: string;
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
  noticePeriod: string;
  currentSalary: number;
  salaryFrequency: string;
  desiredCompensation: string;
  yearsExperience: number;
  summary: string;
  speculativePitch: string;
  skills: string[];
  workHistory: ParsedWorkEntry[];
  education: ParsedEducationEntry[];
  certifications: string[];
  languages: string[];
}

function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function clampStringArray(val: unknown, maxItems: number, maxItemLen: number): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of val) {
    const cleaned = clampString(item, maxItemLen);
    if (cleaned && !seen.has(cleaned.toLowerCase())) {
      seen.add(cleaned.toLowerCase());
      result.push(cleaned);
      if (result.length >= maxItems) break;
    }
  }
  return result;
}

function generateCandidateNumber(): string {
  const digits = String(Date.now()).slice(-4);
  const rand = Math.floor(10 + Math.random() * 89);
  return `EXP-${digits}${rand}`;
}

function normalizeNoticePeriod(raw: unknown): string {
  const str = clampString(raw, 60).toLowerCase();
  if (!str) return '';
  if (str.includes('immediate')) return 'Immediately Available';
  if (str.includes('2 week') || str.includes('two week') || str.includes('14 day')) return '2 Weeks';
  if (str.includes('calendar')) return '1 Calendar Month';
  if (str.includes('30') || str.includes('1 month') || str.includes('one month')) return '30 Days';
  return '';
}

function normalizeSalaryFrequency(raw: unknown): string {
  const str = clampString(raw, 40).toLowerCase();
  if (!str) return '';
  if (str.includes('hour') || str.includes('/hr') || str.includes('p/h')) return 'Per Hour';
  if (str.includes('month') || str.includes('pm') || str.includes('ctc')) return 'Per Month';
  return '';
}

function normalizeParsedCandidate(
  raw: Record<string, unknown>,
  fallbackName = 'Unnamed Candidate'
): ParsedCandidatePayload {
  const workHistory: ParsedWorkEntry[] = Array.isArray(raw.workHistory)
    ? raw.workHistory.slice(0, 15).map((entry: unknown) => {
        const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
        return {
          company: clampString(obj.company, 120) || 'Company',
          role: clampString(obj.role, 120) || 'Role',
          period: clampString(obj.period, 80),
          industry: clampString(obj.industry, 100) || 'Technology & Services',
          highlights: clampString(obj.highlights, 1200),
          anonymizedSummary: clampString(obj.anonymizedSummary, 1200) || clampString(obj.highlights, 1200),
        };
      })
    : [];

  const education: ParsedEducationEntry[] = Array.isArray(raw.education)
    ? raw.education.slice(0, 10).map((entry: unknown) => {
        const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
        return {
          institution: clampString(obj.institution, 140) || 'Institution',
          degree: clampString(obj.degree, 140),
          year: clampString(obj.year, 40),
        };
      })
    : [];

  const rawYears = typeof raw.yearsExperience === 'number' ? raw.yearsExperience : Number(raw.yearsExperience);
  const yearsExperience = Number.isFinite(rawYears) ? Math.max(0, Math.min(70, Math.round(rawYears * 10) / 10)) : 0;

  const rawSalary = typeof raw.currentSalary === 'number' ? raw.currentSalary : Number(String(raw.currentSalary ?? '').replace(/[^0-9.]/g, ''));
  const currentSalary = Number.isFinite(rawSalary) ? Math.max(0, Math.min(100000000, Math.round(rawSalary))) : 0;

  const suburb = clampString(raw.suburb, 120);
  const city = clampString(raw.city, 120);
  const state = clampString(raw.state, 120);
  const explicitLoc = clampString(raw.location, 160);
  const combinedLoc = [suburb, city, state].filter(Boolean).join(', ') || explicitLoc;

  const citizenship = clampString(raw.citizenship, 80);
  const isSouthAfrican = citizenship.toLowerCase().includes('south africa');
  const passportNumber = isSouthAfrican ? '' : clampString(raw.passportNumber, 60);

  const rawNotice = clampString(raw.noticePeriod, 60);
  const noticePeriod = (VALID_NOTICE_PERIODS as readonly string[]).includes(rawNotice)
    ? rawNotice
    : normalizeNoticePeriod(rawNotice);

  const rawFreq = clampString(raw.salaryFrequency, 30);
  const salaryFrequency = (VALID_SALARY_FREQUENCIES as readonly string[]).includes(rawFreq)
    ? rawFreq
    : normalizeSalaryFrequency(rawFreq) || (currentSalary > 0 ? (currentSalary < 5000 ? 'Per Hour' : 'Per Month') : '');

  const summary = clampString(raw.summary, 3000);
  const speculativePitch = clampString(raw.speculativePitch, 3000) || summary;

  return {
    candidateNumber: clampString(raw.candidateNumber, 40) || generateCandidateNumber(),
    fullName: clampString(raw.fullName, 120) || clampString(fallbackName, 120) || 'Unnamed Candidate',
    currentTitle: clampString(raw.currentTitle, 120),
    email: clampString(raw.email, 160),
    whatsappPhone: clampString(raw.whatsappPhone || raw.phone, 40),
    secondPhone: clampString(raw.secondPhone, 40),
    linkedinUrl: clampString(raw.linkedinUrl, 300),
    githubUrl: clampString(raw.githubUrl, 300),
    portfolioUrl: clampString(raw.portfolioUrl, 300),
    suburb,
    city,
    state,
    location: combinedLoc,
    citizenship,
    passportNumber,
    idNumber: clampString(raw.idNumber, 60),
    dateOfBirth: clampString(raw.dateOfBirth, 40),
    noticePeriod,
    currentSalary,
    salaryFrequency,
    desiredCompensation: clampString(raw.desiredCompensation, 80),
    yearsExperience,
    summary,
    speculativePitch,
    skills: clampStringArray(raw.skills, 30, 80),
    workHistory,
    education,
    certifications: clampStringArray(raw.certifications, 15, 100),
    languages: clampStringArray(raw.languages, 10, 60),
  };
}

// Verify Firebase Auth ID token using Google Identity Toolkit REST endpoint
async function verifyFirebaseIdToken(req: Request): Promise<{ uid: string; email?: string } | null> {
  const authHeader = req.headers.authorization;
  const idToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken || !firebaseConfig.apiKey) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { users?: Array<{ localId?: string; email?: string }> };
    const user = data.users?.[0];
    if (!user?.localId) return null;
    return { uid: user.localId, email: user.email };
  } catch {
    return null;
  }
}

function isSafeSegment(val: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(val);
}

// Firestore REST conversion helpers
type FirestoreRestValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { arrayValue: { values: FirestoreRestValue[] } }
  | { mapValue: { fields: Record<string, FirestoreRestValue> } };

function toFirestoreValue(val: unknown): FirestoreRestValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreRestValue> {
  const fields: Record<string, FirestoreRestValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

const VALID_ATTACHMENT_LABELS = [
  'Original CV',
  'ID',
  'Passport',
  'Formatted CV',
  'Candidate Summary',
] as const;

interface StoredAttachmentMeta {
  id: string;
  label: (typeof VALID_ATTACHMENT_LABELS)[number];
  fileName: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

function saveCandidateAttachmentFile(params: {
  uid: string;
  candidateId: string;
  label: (typeof VALID_ATTACHMENT_LABELS)[number];
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): StoredAttachmentMeta {
  const attId = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dirPath = path.join(UPLOADS_ROOT, params.uid, params.candidateId);
  fs.mkdirSync(dirPath, { recursive: true });
  const binPath = path.join(dirPath, `${attId}.bin`);
  const metaPath = path.join(dirPath, `${attId}.meta.json`);

  const meta: StoredAttachmentMeta = {
    id: attId,
    label: params.label,
    fileName: clampString(params.fileName, 200) || 'attachment',
    url: `/api/candidates/${params.candidateId}/attachments/${attId}`,
    mimeType: clampString(params.mimeType, 120) || 'application/octet-stream',
    sizeBytes: params.buffer.length,
    uploadedAt: new Date().toISOString(),
  };

  fs.writeFileSync(binPath, params.buffer);
  fs.writeFileSync(metaPath, JSON.stringify(meta));
  return meta;
}

function splitFullName(fullName: string): { first_name: string; last_name: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first_name: '', last_name: '' };
  if (parts.length === 1) return { first_name: parts[0].slice(0, 120), last_name: '' };
  return {
    first_name: parts.slice(0, -1).join(' ').slice(0, 120),
    last_name: parts[parts.length - 1].slice(0, 120),
  };
}

function normalizeCandidateStageForServer(raw: string): string {
  const s = (raw || '').trim();
  if (s === 'Screening') return 'Screened';
  if (s === 'Interviewing') return 'Interview';
  const valid = ['Sourced', 'Screened', 'Submitted', 'Interview', 'Offer', 'Placed', 'Rejected', 'Archived'];
  return valid.includes(s) ? s : 'Sourced';
}

function splitWorkPeriod(period: string): { start_date: string; end_date: string; is_current: boolean } {
  const raw = (period || '').trim();
  if (!raw) return { start_date: '', end_date: '', is_current: false };
  const parts = raw.split(/\s*(?:–|—|-|to)\s*/i).map((p) => p.trim()).filter(Boolean);
  const start_date = (parts[0] || '').slice(0, 60);
  const endRaw = (parts[1] || '').slice(0, 60);
  const is_current = /present|current|now|date/i.test(endRaw);
  return {
    start_date,
    end_date: is_current ? '' : endRaw,
    is_current,
  };
}

function toDocCandidateInput(rawInput: unknown): DocCandidateInput | null {
  if (!rawInput || typeof rawInput !== 'object') return null;
  const raw = rawInput as Record<string, unknown>;

  const first = clampString(raw.first_name, 120);
  const last = clampString(raw.last_name, 120);
  const fullName =
    clampString(raw.fullName ?? raw.full_name, 160) ||
    [first, last].filter(Boolean).join(' ').trim();
  if (!fullName) return null;

  const rawExp = Array.isArray(raw.workHistory)
    ? raw.workHistory
    : Array.isArray(raw.experience)
      ? raw.experience
      : [];

  const workHistory = rawExp.map((entry: unknown) => {
    const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const startDate = clampString(obj.start_date, 60);
    const endDate = clampString(obj.end_date, 60);
    const derivedPeriod =
      clampString(obj.period, 80) ||
      (startDate
        ? `${startDate} – ${obj.is_current ? 'Present' : endDate || 'Present'}`
        : endDate);
    return {
      company: clampString(obj.company, 200) || 'Company',
      role: clampString(obj.role ?? obj.job_title, 200) || 'Role',
      period: derivedPeriod,
      industry: clampString(obj.industry, 140),
      highlights: clampString(obj.highlights ?? obj.summary, 6000),
      anonymizedSummary: clampString(obj.anonymizedSummary ?? obj.anonymized_summary, 6000),
    };
  });

  const rawEdu = Array.isArray(raw.education) ? raw.education : [];
  const education = rawEdu.map((entry: unknown) => {
    const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const degreeBase = clampString(obj.degree, 200);
    const major = clampString(obj.major, 200);
    const fullDegree = major && !degreeBase.toLowerCase().includes(major.toLowerCase())
      ? `${degreeBase}${degreeBase ? ' · ' : ''}${major}`
      : degreeBase;
    const startDate = clampString(obj.start_date, 60);
    const endDate = clampString(obj.end_date, 60);
    const year =
      clampString(obj.year, 60) ||
      [startDate, obj.currently_pursuing ? 'Present' : endDate].filter(Boolean).join(' – ');
    return {
      institution: clampString(obj.institution, 240),
      degree: fullDegree || 'Qualification',
      year,
    };
  });

  const skillsRaw = raw.skills ?? raw.skill_set;
  const skills = Array.isArray(skillsRaw)
    ? skillsRaw.map((s) => clampString(s, 160)).filter(Boolean)
    : [];

  const certsRaw = raw.certifications;
  const certifications = Array.isArray(certsRaw)
    ? certsRaw.map((s) => clampString(s, 160)).filter(Boolean)
    : [];

  const langsRaw = raw.languages;
  const languages = Array.isArray(langsRaw)
    ? langsRaw.map((s) => clampString(s, 80)).filter(Boolean)
    : [];

  const currentSalaryVal = Number(raw.currentSalary ?? raw.current_salary ?? 0) || 0;
  const expectedSalaryVal = Number(raw.expected_salary ?? 0) || 0;
  const desiredComp =
    clampString(raw.desiredCompensation, 120) ||
    (expectedSalaryVal > 0 ? `R ${expectedSalaryVal.toLocaleString('en-ZA')}` : '');

  return {
    candidateNumber: clampString(raw.candidateNumber ?? raw.legacy_code, 80),
    fullName,
    currentTitle: clampString(raw.currentTitle ?? raw.current_job_title, 160),
    email: clampString(raw.email, 180),
    whatsappPhone: clampString(raw.whatsappPhone ?? raw.mobile, 45),
    secondPhone: clampString(raw.secondPhone ?? raw.phone, 45),
    linkedinUrl: clampString(raw.linkedinUrl ?? raw.linkedin_url, 500),
    githubUrl: clampString(raw.githubUrl, 500),
    portfolioUrl: clampString(raw.portfolioUrl ?? raw.sharepoint_url, 500),
    suburb: clampString(raw.suburb ?? raw.street, 240),
    city: clampString(raw.city, 120),
    state: clampString(raw.state ?? raw.state_province, 120),
    location: clampString(raw.location ?? raw.current_location, 240),
    citizenship: clampString(raw.citizenship, 120),
    passportNumber: clampString(raw.passportNumber ?? raw.passport_number, 80),
    idNumber: clampString(raw.idNumber ?? raw.id_number, 80),
    dateOfBirth: clampString(raw.dateOfBirth ?? raw.date_of_birth, 40),
    noticePeriod: clampString(raw.noticePeriod ?? raw.notice_period, 80),
    currentSalary: currentSalaryVal,
    salaryFrequency: clampString(raw.salaryFrequency ?? raw.salary_frequency, 40),
    desiredCompensation: desiredComp,
    yearsExperience: Number(raw.yearsExperience ?? raw.experience_years ?? 0) || 0,
    summary: clampString(raw.summary ?? raw.candidate_summary, 6000),
    speculativePitch: clampString(raw.speculativePitch ?? raw.speculative_pitch, 4000),
    skills,
    workHistory,
    education,
    certifications,
    languages,
    recruiterNotes: clampString(raw.recruiterNotes, 4000),
  };
}

async function commitCandidateToFirestore(params: {
  idToken: string;
  ownerId: string;
  candidate: ParsedCandidatePayload;
  sourceFileName: string;
  stage: string;
  recruiterNotes: string;
  uploadedFile?: {
    originalname: string;
    mimetype: string;
    buffer: Buffer;
  };
}): Promise<{ candidateId: string; attachments: StoredAttachmentMeta[] }> {
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  if (!projectId) {
    throw new Error('Firebase projectId is not configured on the server.');
  }

  const candidateId = `cand_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const activityId = `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const docBase = `projects/${projectId}/databases/${databaseId}/documents`;

  const emptyDocRef = { fileName: '', url: '', sizeBytes: 0, uploadedAt: '' };
  const attachments: StoredAttachmentMeta[] = [];

  if (params.uploadedFile && isSafeSegment(params.ownerId) && isSafeSegment(candidateId)) {
    const savedAtt = saveCandidateAttachmentFile({
      uid: params.ownerId,
      candidateId,
      label: 'Original CV',
      fileName: params.uploadedFile.originalname || params.sourceFileName || 'Original_CV.pdf',
      mimeType: params.uploadedFile.mimetype || 'application/octet-stream',
      buffer: params.uploadedFile.buffer,
    });
    attachments.push(savedAtt);
  }

  const { first_name, last_name } = splitFullName(params.candidate.fullName);
  const normalizedStage = normalizeCandidateStageForServer(params.stage);
  const latestWork = params.candidate.workHistory[0];
  const highestEdu = params.candidate.education[0];
  const cleanFreq =
    params.candidate.salaryFrequency === 'Per Month' ||
    params.candidate.salaryFrequency === 'Per Hour' ||
    params.candidate.salaryFrequency === 'Per Annum'
      ? params.candidate.salaryFrequency
      : '';

  const candidateDocData: Record<string, unknown> = {
    ownerId: params.ownerId,
    legacy_code: clampString(params.candidate.candidateNumber, 80) || generateCandidateNumber(),
    first_name,
    last_name,
    full_name: clampString(params.candidate.fullName, 160) || 'Unnamed Candidate',
    email: clampString(params.candidate.email, 180),
    secondary_email: '',
    phone: clampString(params.candidate.secondPhone, 45),
    mobile: clampString(params.candidate.whatsappPhone, 45),
    id_number: clampString(params.candidate.idNumber, 80),
    passport_number: clampString(params.candidate.passportNumber, 80),
    date_of_birth: clampString(params.candidate.dateOfBirth, 40),
    citizenship: clampString(params.candidate.citizenship, 120),
    street: clampString(params.candidate.suburb, 240),
    city: clampString(params.candidate.city, 120),
    state_province: clampString(params.candidate.state, 120),
    zip_code: '',
    country: clampString(params.candidate.citizenship, 120).toLowerCase().includes('south africa')
      ? 'South Africa'
      : '',
    region: '',
    municipality: '',
    current_location: clampString(params.candidate.location, 240),
    open_to_relocation: false,
    current_employer: clampString(latestWork?.company, 160),
    current_job_title: clampString(params.candidate.currentTitle, 160),
    experience_years: Math.max(0, Math.min(80, Number(params.candidate.yearsExperience) || 0)),
    highest_qualification: clampString(highestEdu?.degree, 240),
    notice_period: clampString(params.candidate.noticePeriod, 80),
    skill_set: params.candidate.skills.slice(0, 50),
    top_technical_skills: clampString(params.candidate.skills.slice(0, 8).join(', '), 1000),
    technologies_tools: clampString(params.candidate.skills.join(', '), 2000),
    certifications: params.candidate.certifications.slice(0, 25),
    candidate_summary: clampString(params.candidate.summary, 6000),
    linkedin_url: clampString(params.candidate.linkedinUrl, 500),
    sharepoint_url: clampString(params.candidate.portfolioUrl || params.candidate.githubUrl, 500),
    currency: 'ZAR',
    current_salary: Math.max(0, Number(params.candidate.currentSalary) || 0),
    expected_salary: Number(String(params.candidate.desiredCompensation || '').replace(/[^0-9.]/g, '')) || 0,
    current_rate: 0,
    expected_rate: 0,
    rate_to_client: 0,
    current_annual_package: 0,
    current_benefits: '',
    annual_leave_days: 0,
    open_to_contract: false,
    open_to_permanent: true,
    candidate_status: normalizedStage,
    candidate_stage: normalizedStage,
    source: 'CV Upload',
    origin: 'AI Parser',
    is_active: normalizedStage !== 'Archived',
    is_hot: false,
    is_fresh: true,
    is_unqualified: false,
    reason_for_rejection: '',
    rating: 0,
    qualified: false,
    technical_recruiter: '',
    sent_to_recruitment_lead: false,
    sent_to_technical_lead: false,
    tl_approved: false,
    rl_approved: false,
    assignment_completed: false,
    assignment_location: '',
    tech_assignment: '',
    ikm_tested: false,
    ikm_1_subject: '',
    ikm_1_score: '',
    ikm_1_percentile: '',
    ikm_2_subject: '',
    ikm_2_score: '',
    ikm_2_percentile: '',
    speculative_pitch: clampString(params.candidate.speculativePitch, 4000),
    salary_frequency: cleanFreq,
    languages: params.candidate.languages.slice(0, 15),
    source_file_name: clampString(params.sourceFileName, 200),
    cv_parsed: true,
    formatted_resume_generated: false,
    candidate_summary_generated: false,
    formatted_resume_doc: emptyDocRef,
    candidate_summary_doc: emptyDocRef,
    attachments,
    candidate_type: 'Unqualified',
  };

  const writes: Array<Record<string, unknown>> = [
    {
      update: {
        name: `${docBase}/candidates/${candidateId}`,
        fields: toFirestoreFields(candidateDocData),
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'created_at', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updated_at', setToServerValue: 'REQUEST_TIME' },
      ],
    },
  ];

  // Normalized child records: candidate_experience
  params.candidate.workHistory.slice(0, 20).forEach((w, idx) => {
    const expId = `exp_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
    const periodInfo = splitWorkPeriod(w.period);
    writes.push({
      update: {
        name: `${docBase}/candidate_experience/${expId}`,
        fields: toFirestoreFields({
          ownerId: params.ownerId,
          candidate_id: candidateId,
          job_title: clampString(w.role, 200),
          company: clampString(w.company, 200),
          start_date: periodInfo.start_date,
          end_date: periodInfo.end_date,
          is_current: periodInfo.is_current,
          summary: clampString(w.highlights, 6000),
          industry: clampString(w.industry, 140),
          anonymized_summary: clampString(w.anonymizedSummary || w.highlights, 6000),
        }),
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'created_at', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updated_at', setToServerValue: 'REQUEST_TIME' },
      ],
    });
  });

  // Normalized child records: candidate_education
  params.candidate.education.slice(0, 15).forEach((e, idx) => {
    const eduId = `edu_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
    writes.push({
      update: {
        name: `${docBase}/candidate_education/${eduId}`,
        fields: toFirestoreFields({
          ownerId: params.ownerId,
          candidate_id: candidateId,
          degree: clampString(e.degree, 200),
          major: '',
          start_date: '',
          end_date: clampString(e.year, 60),
          institution: clampString(e.institution, 240),
          currently_pursuing: /present|current/i.test(e.year || ''),
        }),
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'created_at', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updated_at', setToServerValue: 'REQUEST_TIME' },
      ],
    });
  });

  const cleanRecruiterNote = clampString(params.recruiterNotes, 8000);
  if (cleanRecruiterNote) {
    const noteId = `note_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    writes.push({
      update: {
        name: `${docBase}/notes/${noteId}`,
        fields: toFirestoreFields({
          ownerId: params.ownerId,
          owner_name: 'Expertism Recruiter',
          note_type: 'CV Screening Note',
          content: cleanRecruiterNote,
          module: 'Candidates',
          parent_id: candidateId,
          candidate_id: candidateId,
          client_id: null,
          contact_id: null,
          job_id: null,
          interview_id: null,
          created_by: 'Expertism Recruiter',
        }),
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'created_at', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updated_at', setToServerValue: 'REQUEST_TIME' },
      ],
    });
  }

  writes.push({
    update: {
      name: `${docBase}/activities/${activityId}`,
      fields: toFirestoreFields({
        ownerId: params.ownerId,
        entityType: 'Candidate',
        entityId: candidateId,
        entityName: clampString(params.candidate.fullName, 140),
        actionType: 'CV Parsed',
        summary: clampString(
          `Parsed CV "${params.sourceFileName}" as ${candidateDocData.legacy_code} with normalized experience & education`,
          500
        ),
      }),
    },
    currentDocument: { exists: false },
    updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
  });

  const commitRes = await fetch(`https://firestore.googleapis.com/v1/${docBase}:commit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({ writes }),
  });

  if (!commitRes.ok) {
    const errText = await commitRes.text();
    throw new Error(`Firestore commit failed (${commitRes.status}): ${errText}`);
  }

  return { candidateId, attachments };
}

const CV_PARSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    fullName: { type: Type.STRING, description: 'Candidate full name.' },
    currentTitle: { type: Type.STRING, description: 'Current or most recent job title.' },
    email: { type: Type.STRING, description: 'Primary email address.' },
    whatsappPhone: { type: Type.STRING, description: 'Primary mobile / WhatsApp number.' },
    secondPhone: { type: Type.STRING, description: 'Secondary / landline / alternative contact number.' },
    linkedinUrl: { type: Type.STRING, description: 'LinkedIn profile URL if mentioned.' },
    githubUrl: { type: Type.STRING, description: 'GitHub page URL if mentioned.' },
    portfolioUrl: { type: Type.STRING, description: 'Personal website or portfolio URL if mentioned.' },
    suburb: { type: Type.STRING, description: 'Suburb or neighborhood if stated.' },
    city: { type: Type.STRING, description: 'City or town.' },
    state: { type: Type.STRING, description: 'State or province (e.g. Gauteng, Western Cape).' },
    location: { type: Type.STRING, description: 'Full location string.' },
    citizenship: { type: Type.STRING, description: 'Citizenship or nationality (e.g. South African).' },
    idNumber: { type: Type.STRING, description: 'National ID number if stated in CV.' },
    passportNumber: { type: Type.STRING, description: 'Passport number if non-South African citizen and present.' },
    dateOfBirth: { type: Type.STRING, description: 'Date of birth (YYYY-MM-DD or as written).' },
    noticePeriod: {
      type: Type.STRING,
      description: 'Notice period if mentioned, normalized to: Immediately Available, 2 Weeks, 30 Days, or 1 Calendar Month.',
    },
    currentSalary: {
      type: Type.NUMBER,
      description: 'Numeric current salary/rate value in Rand (digits only, 0 if not mentioned).',
    },
    salaryFrequency: {
      type: Type.STRING,
      description: 'Per Month or Per Hour if salary/rate is mentioned, otherwise empty string.',
    },
    desiredCompensation: { type: Type.STRING },
    yearsExperience: { type: Type.NUMBER, description: 'Estimated total years of professional experience.' },
    summary: { type: Type.STRING, description: 'Concise 2-4 sentence executive professional summary.' },
    speculativePitch: {
      type: Type.STRING,
      description:
        'Discreet third-person speculative sales summary removing ALL candidate names, emails, phones, and employer names so clients cannot identify the candidate.',
    },
    skills: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 25 canonical skills, technologies, and domain competencies.',
    },
    workHistory: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          company: { type: Type.STRING },
          role: { type: Type.STRING },
          period: { type: Type.STRING },
          industry: { type: Type.STRING, description: 'Employer industry sector (e.g. Retail Banking, Mining Tech, SaaS).' },
          highlights: { type: Type.STRING, description: 'Key achievements and responsibilities separated by newlines.' },
          anonymizedSummary: {
            type: Type.STRING,
            description:
              'AI-rewritten experience summary for this role with ALL company names, brand/product names, and personal identifiers completely stripped so potential clients cannot identify the employer or candidate.',
          },
        },
      },
      description: 'Chronological work history, most recent first.',
    },
    education: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          institution: { type: Type.STRING },
          degree: { type: Type.STRING },
          year: { type: Type.STRING },
        },
      },
    },
    certifications: { type: Type.ARRAY, items: { type: Type.STRING } },
    languages: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['fullName', 'email', 'whatsappPhone', 'skills', 'workHistory', 'speculativePitch'],
};

class HttpStatusError extends Error {
  statusCode: number;
  upstreamStatusCode?: number;
  stage?: string;
  details?: string;
  constructor(
    statusCode: number,
    message: string,
    options?: { upstreamStatusCode?: number; stage?: string; details?: string }
  ) {
    super(message);
    this.statusCode = statusCode;
    this.upstreamStatusCode = options?.upstreamStatusCode;
    this.stage = options?.stage;
    this.details = options?.details;
  }
}

function stripMarkdownJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

// Nginx intercepts 403, 502, 503, and 504 with HTML pages (/forbidden.html or /warmup.html),
// so API JSON endpoints must never emit those HTTP status codes directly.
function toSafeApiHttpStatus(statusCode: number, isTransient: boolean): number {
  if (statusCode === 403) return 500;
  if (statusCode === 502 || statusCode === 503 || statusCode === 504) {
    return isTransient ? 429 : 500;
  }
  return statusCode >= 400 && statusCode < 600 ? statusCode : 500;
}

function extractReadableGeminiError(err: unknown): {
  statusCode: number;
  upstreamStatusCode: number;
  message: string;
  details: string;
  isTransient: boolean;
} {
  const errObj = (err && typeof err === 'object' ? err : {}) as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    message?: unknown;
  };
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof errObj.message === 'string'
        ? errObj.message
        : String(err || 'Upstream AI service error.');

  let parsedCode =
    typeof errObj.status === 'number'
      ? errObj.status
      : typeof errObj.statusCode === 'number'
        ? errObj.statusCode
        : 500;
  let parsedMsg = rawMessage;

  try {
    const maybeObj = JSON.parse(rawMessage) as {
      error?: { code?: number; message?: string; status?: string };
    };
    if (maybeObj?.error) {
      if (typeof maybeObj.error.code === 'number') parsedCode = maybeObj.error.code;
      if (typeof maybeObj.error.message === 'string') parsedMsg = maybeObj.error.message;
    }
  } catch {
    // rawMessage is not JSON
  }

  const lower = parsedMsg.toLowerCase();
  const isTransient =
    parsedCode === 503 ||
    parsedCode === 429 ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('timeout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed');

  if (
    parsedCode === 403 ||
    parsedCode === 401 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid')
  ) {
    return {
      statusCode: 500,
      upstreamStatusCode: parsedCode,
      message: `Gemini API authentication failed (upstream ${parsedCode}): Check GEMINI_API_KEY in Settings > Secrets.`,
      details: parsedMsg,
      isTransient: false,
    };
  }

  if (parsedCode === 404 || lower.includes('not_found')) {
    return {
      statusCode: 404,
      upstreamStatusCode: 404,
      message: `Gemini model not found or unavailable (404): ${parsedMsg}`,
      details: parsedMsg,
      isTransient: false,
    };
  }

  if (isTransient) {
    const upstreamCode = parsedCode >= 400 && parsedCode < 600 ? parsedCode : 503;
    return {
      statusCode: 429,
      upstreamStatusCode: upstreamCode,
      message: `AI CV parser temporarily unavailable (upstream HTTP ${upstreamCode}): ${parsedMsg}`,
      details: parsedMsg,
      isTransient: true,
    };
  }

  const upstreamStatusCode = parsedCode >= 400 && parsedCode < 600 ? parsedCode : 500;
  return {
    statusCode: toSafeApiHttpStatus(upstreamStatusCode, false),
    upstreamStatusCode,
    message: `AI CV parser error (upstream HTTP ${upstreamStatusCode}): ${parsedMsg}`,
    details: parsedMsg,
    isTransient: false,
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateJsonWithRetry(params: {
  contents: unknown;
  systemInstruction: string;
  responseSchema: unknown;
  contextLabel?: string;
}) {
  const attempts: Array<{ model: string; thinkingLevel?: ThinkingLevel; delayMs: number }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 0 },
    { model: 'gemini-3.1-flash-lite', delayMs: 500 },
    { model: 'gemini-3.1-flash-lite', delayMs: 1200 },
  ];

  let lastError: unknown;
  const attemptSummaries: string[] = [];
  let sawQuotaExceeded = false;

  for (let idx = 0; idx < attempts.length; idx += 1) {
    const attempt = attempts[idx];
    if (attempt.delayMs > 0) {
      await sleep(attempt.delayMs);
    }
    try {
      return await ai.models.generateContent({
        model: attempt.model,
        contents: params.contents as never,
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: params.responseSchema as never,
          ...(attempt.thinkingLevel ? { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } } : {}),
        },
      });
    } catch (err) {
      lastError = err;
      const info = extractReadableGeminiError(err);
      if (info.upstreamStatusCode === 429 || info.details.toLowerCase().includes('quota')) {
        sawQuotaExceeded = true;
      }
      attemptSummaries.push(`${attempt.model} -> ${info.upstreamStatusCode}: ${info.details}`);
      console.error('[Gemini Retry]', {
        context: params.contextLabel || 'generateJson',
        attempt: idx + 1,
        model: attempt.model,
        statusCode: info.statusCode,
        upstreamStatusCode: info.upstreamStatusCode,
        isTransient: info.isTransient,
        message: info.details,
      });
      if (!info.isTransient) {
        throw new HttpStatusError(info.statusCode, info.message, {
          upstreamStatusCode: info.upstreamStatusCode,
          stage: 'ai-extraction',
          details: attemptSummaries.join(' | '),
        });
      }
    }
  }

  const finalInfo = extractReadableGeminiError(lastError);
  const message = sawQuotaExceeded
    ? 'Gemini free-tier daily quota was reached (HTTP 429) and the fallback model is currently busy. Select a billing-enabled API key in Settings > Secrets or retry in a moment.'
    : finalInfo.message;

  throw new HttpStatusError(finalInfo.statusCode, message, {
    upstreamStatusCode: sawQuotaExceeded ? 429 : finalInfo.upstreamStatusCode,
    stage: 'ai-extraction',
    details: attemptSummaries.join(' | '),
  });
}

async function extractTextOrPartsFromFile(file: Express.Multer.File) {
  const ext = path.extname(file.originalname).toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();

  if (ext === '.doc' || mime === 'application/msword') {
    throw new HttpStatusError(
      400,
      'Legacy binary .doc files are not supported directly. Please save the CV as .pdf or .docx and upload again.'
    );
  }

  if (
    mime === 'application/pdf' ||
    ext === '.pdf' ||
    mime.startsWith('image/') ||
    ['.png', '.jpg', '.jpeg', '.webp'].includes(ext)
  ) {
    const resolvedMime =
      ext === '.pdf'
        ? 'application/pdf'
        : mime.startsWith('image/')
          ? mime
          : ext === '.png'
            ? 'image/png'
            : ext === '.webp'
              ? 'image/webp'
              : 'image/jpeg';
    return {
      parts: [
        {
          inlineData: {
            mimeType: resolvedMime,
            data: file.buffer.toString('base64'),
          },
        },
      ],
    };
  }

  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx'
  ) {
    try {
      const result = await mammoth.extractRawText({ buffer: file.buffer });
      const extracted = result.value?.trim();
      if (!extracted) {
        throw new HttpStatusError(400, 'Could not extract readable text from the uploaded DOCX file.');
      }
      return {
        parts: [{ text: `CV DOCUMENT CONTENT (${file.originalname}):\n\n${extracted}` }],
      };
    } catch (err) {
      if (err instanceof HttpStatusError) throw err;
      throw new HttpStatusError(
        400,
        'Unable to read the uploaded .docx file. Ensure it is a valid Word (.docx) document or convert it to PDF.'
      );
    }
  }

  // Reject binary payloads masquerading as text
  if (file.buffer.includes(0)) {
    throw new HttpStatusError(
      400,
      `Unsupported binary file format (${ext || mime || 'unknown'}). Please upload a PDF, DOCX, TXT, or CV image.`
    );
  }

  const textContent = file.buffer.toString('utf8').trim();
  if (!textContent) {
    throw new HttpStatusError(400, 'Uploaded CV file appears to be empty.');
  }
  return {
    parts: [{ text: `CV DOCUMENT CONTENT (${file.originalname}):\n\n${textContent}` }],
  };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 12 * 1024 * 1024 },
  });

  let viteReady = isProduction;

  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'expertism-ats-crm',
      viteReady,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      firebaseConfigured: Boolean(firebaseConfig.projectId && firebaseConfig.apiKey),
      timestamp: new Date().toISOString(),
    });
  });

  // Backend CV Parsing & Auto-Population Endpoint
  app.post('/api/cv/parse', upload.single('file'), async (req, res) => {
    const reqMode = req.file ? 'file' : 'paste';
    const body = (req.body || {}) as Record<string, unknown>;
    const rawTextInput = typeof body.textContent === 'string' ? body.textContent.trim() : '';
    const file = req.file;
    const fileName = file?.originalname || clampString(body.fileName, 200) || 'pasted-cv.txt';

    try {
      if (!process.env.GEMINI_API_KEY) {
        console.error('[CV Parse Error]', {
          mode: reqMode,
          fileName,
          statusCode: 500,
          stage: 'config',
          message: 'GEMINI_API_KEY is not configured on the server.',
        });
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
          statusCode: 500,
          stage: 'config',
        });
        return;
      }

      if (!file && !rawTextInput) {
        res.status(400).json({
          error: 'Please upload a CV file (.pdf, .docx, .txt, or image) or paste CV text.',
          statusCode: 400,
          stage: 'validation',
        });
        return;
      }

      const fallbackName = path.basename(fileName, path.extname(fileName)).replace(/[_-]+/g, ' ');

      const contentParts = file
        ? (await extractTextOrPartsFromFile(file)).parts
        : [{ text: `CV DOCUMENT CONTENT (${fileName}):\n\n${rawTextInput}` }];

      const response = await generateJsonWithRetry({
        contextLabel: `cv-parse:${reqMode}:${fileName}`,
        contents: [
          {
            role: 'user',
            parts: [
              ...contentParts,
              {
                text: [
                  'Extract all candidate profile details from this CV into the requested JSON schema.',
                  'Include WhatsApp/mobile number, secondary phone, email, GitHub URL, LinkedIn URL, suburb, city, state/province, citizenship, South African ID number, passport number (if non-SA citizen), date of birth, notice period, and current Rand salary + frequency.',
                  'CRITICAL DISCREET MARKETING REQUIREMENT: Also generate `speculativePitch` (third-person sales overview) and for EVERY `workHistory` entry, populate `industry` and `anonymizedSummary` completely stripping the candidate name, company name, proprietary product names, and personal identifiers so potential clients cannot identify the candidate or employer.',
                ].join(' '),
              },
            ],
          },
        ],
        systemInstruction:
          'You are Expertism’s South African & international recruitment CV extraction engine. Extract facts accurately without hallucinating, and write discreet anonymized summaries for speculative client marketing.',
        responseSchema: CV_PARSE_SCHEMA,
      });

      const rawJson = stripMarkdownJsonFences(response.text ?? '{}');
      let parsedObj: Record<string, unknown>;
      try {
        parsedObj = JSON.parse(rawJson) as Record<string, unknown>;
      } catch (parseErr) {
        console.error('[CV Parse Error]', {
          mode: reqMode,
          fileName,
          statusCode: 422,
          stage: 'json-parse',
          message: parseErr instanceof Error ? parseErr.message : 'Malformed JSON returned by AI',
        });
        res.status(422).json({
          error: 'CV parser returned malformed JSON output. Please try again.',
          statusCode: 422,
          stage: 'json-parse',
        });
        return;
      }

      const candidate = normalizeParsedCandidate(parsedObj, fallbackName);

      const autoSave = body.autoSave === 'true' || body.autoSave === true;
      const authHeader = req.headers.authorization;
      const idToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const ownerId = clampString(body.ownerId, 128);

      let savedToDatabase = false;
      let candidateId: string | undefined;
      let savedAttachments: StoredAttachmentMeta[] = [];
      let saveError: string | undefined;

      if (autoSave && idToken && ownerId) {
        const requestedStage = clampString(body.stage, 40);
        const stage = normalizeCandidateStageForServer(requestedStage);
        const recruiterNotes = clampString(body.recruiterNotes, 4000);

        try {
          const saved = await commitCandidateToFirestore({
            idToken,
            ownerId,
            candidate,
            sourceFileName: fileName,
            stage,
            recruiterNotes,
            uploadedFile: file
              ? {
                  originalname: file.originalname,
                  mimetype: file.mimetype,
                  buffer: file.buffer,
                }
              : undefined,
          });
          savedToDatabase = true;
          candidateId = saved.candidateId;
          savedAttachments = saved.attachments;
        } catch (err) {
          saveError = err instanceof Error ? err.message : 'Failed to commit parsed candidate to Firestore.';
          console.error('[CV Auto-Save Error]', {
            mode: reqMode,
            fileName,
            ownerId,
            stage: 'database-save',
            message: saveError,
          });
        }
      }

      res.json({
        candidate,
        candidateId,
        savedToDatabase,
        attachments: savedAttachments,
        saveError,
        extractedMeta: {
          fileName,
          mimeType: file?.mimetype || 'text/plain',
          fileSize: file?.size || Buffer.byteLength(rawTextInput, 'utf8'),
          parsedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      if (err instanceof HttpStatusError) {
        const safeStatus = toSafeApiHttpStatus(err.statusCode, err.statusCode === 429);
        console.error('[CV Parse Error]', {
          mode: reqMode,
          fileName,
          statusCode: safeStatus,
          upstreamStatusCode: err.upstreamStatusCode,
          stage: err.stage || 'cv-parse',
          message: err.message,
          details: err.details,
        });
        res.status(safeStatus).json({
          error: err.message,
          statusCode: safeStatus,
          upstreamStatusCode: err.upstreamStatusCode,
          stage: err.stage || 'cv-parse',
          details: err.details,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unexpected error while parsing CV.';
      console.error('[CV Parse Error]', {
        mode: reqMode,
        fileName,
        statusCode: 500,
        stage: 'cv-parse',
        message,
        err,
      });
      res.status(500).json({
        error: message,
        statusCode: 500,
        stage: 'cv-parse',
      });
    }
  });

  // Polish copy for either Formal Formatted Resume or Discreet Speculative Summary
  app.post('/api/resume/polish', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
        });
        return;
      }

      const { candidate: rawCandidate, targetRole, targetCompany, mode = 'formal' } = (req.body || {}) as {
        candidate?: unknown;
        targetRole?: string;
        targetCompany?: string;
        mode?: 'formal' | 'speculative';
      };

      const candidate = toDocCandidateInput(rawCandidate);
      if (!candidate || !candidate.fullName) {
        res.status(400).json({ error: 'Candidate payload is required.' });
        return;
      }

      const workList = candidate.workHistory || [];
      const prompt = [
        `Mode: ${mode === 'speculative' ? 'DISCREET SPECULATIVE SALES SUMMARY (strip ALL names and companies)' : 'FORMAL CLIENT-READY RESUME'}`,
        `Candidate Reference: ${candidate.candidateNumber || 'N/A'} | Title: ${candidate.currentTitle || 'Candidate'}`,
        mode === 'formal' ? `Name: ${candidate.fullName}` : 'Name: REDACTED',
        targetRole ? `Target Role: ${targetRole}` : '',
        targetCompany ? `Target Client: ${targetCompany}` : '',
        `Current Intro:\n${(mode === 'speculative' ? candidate.speculativePitch || candidate.summary : candidate.summary) || 'None provided.'}`,
        `Work History:\n${workList
          .map(
            (w, idx) =>
              `[${idx}] ${w.role} | Industry: ${w.industry || 'Unspecified'} | Company: ${
                mode === 'speculative' ? 'REDACTED' : w.company
              } (${w.period}):\n${w.highlights || w.anonymizedSummary || ''}`
          )
          .join('\n\n')}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const systemInstruction =
        mode === 'speculative'
          ? 'You are an executive recruitment copywriter at Expertism creating a discreet speculative candidate summary for business development. Write a persuasive 3-4 sentence third-person pitch and rewrite each work history entry into high-impact anonymized bullets. NEVER mention the candidate name, company names, emails, or identifying internal product names.'
          : 'You are an executive recruitment editor at Expertism. Refine the candidate’s executive summary (3-4 crisp sentences) and polish each work history entry’s highlights into strong, action-oriented bullet lines separated by newlines. Strictly preserve factual dates, employers, titles, and metrics.';

      const response = await generateJsonWithRetry({
        contents: prompt,
        systemInstruction,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            polishedHighlights: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Refined bullet lines corresponding 1-to-1 with each input workHistory item.',
            },
          },
          required: ['summary', 'polishedHighlights'],
        },
      });

      let parsed: { summary?: string; polishedHighlights?: string[] };
      try {
        parsed = JSON.parse(stripMarkdownJsonFences(response.text ?? '{}')) as {
          summary?: string;
          polishedHighlights?: string[];
        };
      } catch {
        res.status(422).json({ error: 'Resume polish returned malformed JSON. Please try again.' });
        return;
      }

      res.json({
        summary: clampString(parsed.summary, 3000) || candidate.summary || '',
        polishedHighlights: Array.isArray(parsed.polishedHighlights)
          ? parsed.polishedHighlights.map((h) => clampString(h, 1200))
          : workList.map((w) => w.highlights || ''),
      });
    } catch (err) {
      if (err instanceof HttpStatusError) {
        const safeStatus = toSafeApiHttpStatus(err.statusCode, err.statusCode === 429);
        res.status(safeStatus).json({ error: err.message, statusCode: safeStatus });
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to polish document copy.';
      console.error('Resume polish error:', err);
      res.status(500).json({ error: message });
    }
  });

  // Generate downloadable Word (.docx) file for Formatted Resume or Candidate Summary
  app.post('/api/documents/generate-docx', async (req, res) => {
    try {
      const { documentType, candidate: rawCandidate, customization } = (req.body || {}) as {
        documentType?: DocumentKind;
        candidate?: unknown;
        customization?: DocumentCustomization;
      };

      const candidate = toDocCandidateInput(rawCandidate);
      if (!candidate || !candidate.fullName) {
        res.status(400).json({ error: 'Candidate profile is required to generate Word document.' });
        return;
      }

      const resolvedType: DocumentKind =
        documentType === 'candidate_summary' ? 'candidate_summary' : 'formatted_resume';

      const buffer = await generateCandidateDocxBuffer({
        documentType: resolvedType,
        candidate,
        customization,
      });

      const safeBase =
        resolvedType === 'candidate_summary'
          ? `${(candidate.candidateNumber || 'EXP_Candidate').replace(/[^a-zA-Z0-9_-]+/g, '_')}_Candidate_Summary.docx`
          : `${candidate.fullName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_Formatted_Resume.docx`;

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${safeBase}"`);
      res.send(buffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate Word document.';
      console.error('DOCX generation error:', err);
      res.status(500).json({ error: message });
    }
  });

  // Upload OR auto-generate final PDF for a candidate's dedicated slot (formatted_resume or candidate_summary)
  app.post(
    '/api/candidates/:candidateId/documents/:docType',
    upload.single('file'),
    async (req, res) => {
      try {
        const authUser = await verifyFirebaseIdToken(req);
        if (!authUser) {
          res.status(401).json({ error: 'Authentication required to upload candidate documents.' });
          return;
        }

        const { candidateId, docType } = req.params;
        if (!isSafeSegment(candidateId) || !isSafeSegment(authUser.uid)) {
          res.status(400).json({ error: 'Invalid candidate identifier.' });
          return;
        }
        if (docType !== 'formatted_resume' && docType !== 'candidate_summary') {
          res.status(400).json({ error: 'Document slot must be formatted_resume or candidate_summary.' });
          return;
        }

        let pdfBuffer: Buffer;
        let originalFileName: string;

        const body = (req.body || {}) as {
          autoGenerate?: boolean | string;
          candidate?: unknown;
          customization?: DocumentCustomization;
        };

        const autoDocCandidate = body.autoGenerate ? toDocCandidateInput(body.candidate) : null;

        if (req.file) {
          const isPdf =
            req.file.mimetype === 'application/pdf' ||
            path.extname(req.file.originalname).toLowerCase() === '.pdf';
          if (!isPdf) {
            res.status(400).json({ error: 'Uploaded finalized document must be a PDF (.pdf) file.' });
            return;
          }
          pdfBuffer = req.file.buffer;
          originalFileName = clampString(req.file.originalname, 200) || `${docType}.pdf`;
        } else if (body.autoGenerate && autoDocCandidate) {
          pdfBuffer = generateSimpleCandidatePdfBuffer({
            documentType: docType,
            candidate: autoDocCandidate,
            customization: body.customization,
          });
          const label =
            docType === 'candidate_summary'
              ? `${autoDocCandidate.candidateNumber || 'EXP'}_Candidate_Summary.pdf`
              : `${(autoDocCandidate.fullName || 'Candidate').replace(/[^a-zA-Z0-9_-]+/g, '_')}_Formatted_Resume.pdf`;
          originalFileName = label.slice(0, 200);
        } else {
          res.status(400).json({ error: 'Please provide a PDF file or autoGenerate candidate payload.' });
          return;
        }

        const dirPath = path.join(UPLOADS_ROOT, authUser.uid, candidateId);
        fs.mkdirSync(dirPath, { recursive: true });
        const filePath = path.join(dirPath, `${docType}.pdf`);
        fs.writeFileSync(filePath, pdfBuffer);

        const uploadedAt = new Date().toISOString();
        res.json({
          fileName: originalFileName,
          url: `/api/candidates/${candidateId}/documents/${docType}`,
          sizeBytes: pdfBuffer.length,
          uploadedAt,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to store candidate PDF.';
        console.error('PDF upload error:', err);
        res.status(500).json({ error: message });
      }
    }
  );

  // Authenticated download/view of candidate PDF slot
  app.get('/api/candidates/:candidateId/documents/:docType', async (req, res) => {
    try {
      const authUser = await verifyFirebaseIdToken(req);
      if (!authUser) {
        res.status(401).json({ error: 'Authentication required to view candidate PDF.' });
        return;
      }

      const { candidateId, docType } = req.params;
      if (
        !isSafeSegment(candidateId) ||
        !isSafeSegment(authUser.uid) ||
        (docType !== 'formatted_resume' && docType !== 'candidate_summary')
      ) {
        res.status(400).json({ error: 'Invalid document request.' });
        return;
      }

      const filePath = path.join(UPLOADS_ROOT, authUser.uid, candidateId, `${docType}.pdf`);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Document PDF not found on server. Please upload or generate it again.' });
        return;
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${docType}.pdf"`);
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to read PDF document.';
      res.status(500).json({ error: message });
    }
  });

  // Authenticated deletion of candidate PDF slot
  app.delete('/api/candidates/:candidateId/documents/:docType', async (req, res) => {
    try {
      const authUser = await verifyFirebaseIdToken(req);
      if (!authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const { candidateId, docType } = req.params;
      if (
        !isSafeSegment(candidateId) ||
        !isSafeSegment(authUser.uid) ||
        (docType !== 'formatted_resume' && docType !== 'candidate_summary')
      ) {
        res.status(400).json({ error: 'Invalid document request.' });
        return;
      }

      const filePath = path.join(UPLOADS_ROOT, authUser.uid, candidateId, `${docType}.pdf`);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete PDF document.';
      res.status(500).json({ error: message });
    }
  });

  // Authenticated upload of labeled candidate attachment (Original CV, ID, Passport, Formatted CV, Candidate Summary)
  app.post(
    '/api/candidates/:candidateId/attachments',
    upload.single('file'),
    async (req, res) => {
      try {
        const authUser = await verifyFirebaseIdToken(req);
        if (!authUser) {
          res.status(401).json({ error: 'Authentication required to upload candidate attachments.' });
          return;
        }

        const { candidateId } = req.params;
        if (!isSafeSegment(candidateId) || !isSafeSegment(authUser.uid)) {
          res.status(400).json({ error: 'Invalid candidate identifier.' });
          return;
        }

        const rawLabel = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
        if (!(VALID_ATTACHMENT_LABELS as readonly string[]).includes(rawLabel)) {
          res.status(400).json({
            error: `Attachment label must be one of: ${VALID_ATTACHMENT_LABELS.join(', ')}.`,
          });
          return;
        }

        if (!req.file) {
          res.status(400).json({ error: 'Please select a file to upload as a candidate attachment.' });
          return;
        }

        const meta = saveCandidateAttachmentFile({
          uid: authUser.uid,
          candidateId,
          label: rawLabel as (typeof VALID_ATTACHMENT_LABELS)[number],
          fileName: req.file.originalname || `${rawLabel.replace(/\s+/g, '_')}.pdf`,
          mimeType: req.file.mimetype || 'application/octet-stream',
          buffer: req.file.buffer,
        });

        res.json(meta);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to store candidate attachment.';
        console.error('Attachment upload error:', err);
        res.status(500).json({ error: message });
      }
    }
  );

  // Authenticated download/view of labeled candidate attachment
  app.get('/api/candidates/:candidateId/attachments/:attachmentId', async (req, res) => {
    try {
      const authUser = await verifyFirebaseIdToken(req);
      if (!authUser) {
        res.status(401).json({ error: 'Authentication required to view candidate attachments.' });
        return;
      }

      const { candidateId, attachmentId } = req.params;
      if (
        !isSafeSegment(candidateId) ||
        !isSafeSegment(authUser.uid) ||
        !isSafeSegment(attachmentId)
      ) {
        res.status(400).json({ error: 'Invalid attachment request.' });
        return;
      }

      const dirPath = path.join(UPLOADS_ROOT, authUser.uid, candidateId);
      const binPath = path.join(dirPath, `${attachmentId}.bin`);
      const metaPath = path.join(dirPath, `${attachmentId}.meta.json`);
      if (!fs.existsSync(binPath)) {
        res.status(404).json({ error: 'Attachment not found on server. Please upload it again.' });
        return;
      }

      let fileName = `${attachmentId}.bin`;
      let mimeType = 'application/octet-stream';
      if (fs.existsSync(metaPath)) {
        try {
          const parsedMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<StoredAttachmentMeta>;
          if (parsedMeta.fileName) fileName = parsedMeta.fileName;
          if (parsedMeta.mimeType) mimeType = parsedMeta.mimeType;
        } catch {
          // Ignore corrupted meta file and use fallback headers
        }
      }

      res.setHeader('Content-Type', mimeType);
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${fileName.replace(/["\r\n]/g, '_')}"`
      );
      fs.createReadStream(binPath).pipe(res);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to read attachment.';
      res.status(500).json({ error: message });
    }
  });

  // Authenticated deletion of labeled candidate attachment
  app.delete('/api/candidates/:candidateId/attachments/:attachmentId', async (req, res) => {
    try {
      const authUser = await verifyFirebaseIdToken(req);
      if (!authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const { candidateId, attachmentId } = req.params;
      if (
        !isSafeSegment(candidateId) ||
        !isSafeSegment(authUser.uid) ||
        !isSafeSegment(attachmentId)
      ) {
        res.status(400).json({ error: 'Invalid attachment request.' });
        return;
      }

      const dirPath = path.join(UPLOADS_ROOT, authUser.uid, candidateId);
      const binPath = path.join(dirPath, `${attachmentId}.bin`);
      const metaPath = path.join(dirPath, `${attachmentId}.meta.json`);
      if (fs.existsSync(binPath)) fs.unlinkSync(binPath);
      if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);

      res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete attachment.';
      res.status(500).json({ error: message });
    }
  });

  // Authenticated cleanup of all stored PDF uploads for the signed-in recruiter
  app.delete('/api/workspace/uploads', async (req, res) => {
    try {
      const authUser = await verifyFirebaseIdToken(req);
      if (!authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!isSafeSegment(authUser.uid)) {
        res.status(400).json({ error: 'Invalid user identifier.' });
        return;
      }
      const userUploadDir = path.resolve(UPLOADS_ROOT, authUser.uid);
      if (!userUploadDir.startsWith(UPLOADS_ROOT + path.sep)) {
        res.status(400).json({ error: 'Invalid upload directory path.' });
        return;
      }
      if (fs.existsSync(userUploadDir)) {
        fs.rmSync(userUploadDir, { recursive: true, force: true });
      }
      res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to clear uploaded documents.';
      res.status(500).json({ error: message });
    }
  });

  // Authenticated contact enrichment using Gemini Interactions API + Google Search grounding
  app.post('/api/contacts/enrich', async (req, res) => {
    try {
      const authUser = await verifyFirebaseIdToken(req);
      if (!authUser) {
        res.status(401).json({ error: 'Authentication required to enrich contacts.' });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
        });
        return;
      }

      const body = (req.body || {}) as {
        fullName?: unknown;
        companyName?: unknown;
        jobTitle?: unknown;
        linkedinUrl?: unknown;
        existingEmail?: unknown;
        existingPhone?: unknown;
      };

      const fullName = clampString(body.fullName, 160);
      if (!fullName) {
        res.status(400).json({ error: 'Contact name is required for enrichment.' });
        return;
      }

      const companyName = clampString(body.companyName, 160);
      const jobTitle = clampString(body.jobTitle, 140);
      const existingEmail = clampString(body.existingEmail, 180);
      const existingPhone = clampString(body.existingPhone, 45);
      const rawLinkedinUrl = clampString(body.linkedinUrl, 500);

      const toSafeHttpUrl = (raw: unknown): string | undefined => {
        if (typeof raw !== 'string') return undefined;
        const trimmed = raw.trim().slice(0, 500);
        if (!trimmed) return undefined;
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            return parsed.toString();
          }
          return undefined;
        } catch {
          return undefined;
        }
      };

      const linkedinUrl = toSafeHttpUrl(rawLinkedinUrl);

      const promptLines = [
        'Search public web sources for business email addresses and work/mobile phone numbers for this contact:',
        `- Name: ${fullName}`,
        companyName ? `- Company: ${companyName}` : '- Company: Not specified',
        jobTitle ? `- Job Title: ${jobTitle}` : '',
        linkedinUrl ? `- LinkedIn Profile: ${linkedinUrl}` : '',
        existingEmail ? `- Existing Email on file (for verification context): ${existingEmail}` : '',
        existingPhone ? `- Existing Phone on file (for verification context): ${existingPhone}` : '',
        '',
        'Rules:',
        '1. Use Google Search to locate publicly listed business emails and phone numbers for this person or their direct company contact page.',
        '2. NEVER invent, fabricate, or guess personal email addresses or phone numbers. If a candidate email or phone is not found in public search results, do NOT include it.',
        '3. Rate confidence honestly as "High" (exact match on official site/profile/press release), "Medium" (reputable directory or company switchboard/team inbox), or "Low" (partial or unverified match).',
        '4. Include the source name and sourceUrl for every returned item when available.',
        '5. If nothing reliable is found, return empty arrays for emails and phones and explain briefly in summary.',
        '',
        'Respond with ONLY a valid JSON object (no markdown commentary) with this exact structure:',
        '{',
        '  "summary": "Brief 1-sentence summary of findings.",',
        '  "emails": [',
        '    { "value": "name@company.com", "source": "Source name", "sourceUrl": "https://...", "confidence": "High", "note": "Optional short note" }',
        '  ],',
        '  "phones": [',
        '    { "value": "+1 555 0100", "type": "work", "source": "Source name", "sourceUrl": "https://...", "confidence": "Medium", "note": "Optional short note" }',
        '  ]',
        '}',
      ].filter(Boolean);

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: promptLines.join('\n'),
        system_instruction:
          'You are a careful B2B contact research assistant. Return strictly factual, publicly sourced business contact details in JSON. Never fabricate or guess contact info.',
        tools: [{ type: 'google_search' }],
        store: false,
      });

      // Extract grounded web citation URLs from model_output annotations
      const sourcesMap = new Map<string, { url: string; title?: string }>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  const safeUrl = toSafeHttpUrl(ann.url);
                  if (safeUrl && !sourcesMap.has(safeUrl)) {
                    sourcesMap.set(safeUrl, {
                      url: safeUrl,
                      title: clampString(ann.title, 160) || undefined,
                    });
                  }
                }
              }
            }
          }
        }
      }

      const rawOutput = String(interaction.output_text ?? '').trim();
      let parsed: {
        summary?: unknown;
        emails?: unknown;
        phones?: unknown;
      } = {};

      if (rawOutput) {
        const stripped = stripMarkdownJsonFences(rawOutput);
        const startIdx = stripped.indexOf('{');
        const endIdx = stripped.lastIndexOf('}');
        const jsonCandidate =
          startIdx >= 0 && endIdx > startIdx ? stripped.slice(startIdx, endIdx + 1) : stripped;
        try {
          parsed = JSON.parse(jsonCandidate) as {
            summary?: unknown;
            emails?: unknown;
            phones?: unknown;
          };
        } catch {
          parsed = {
            summary: 'Could not parse structured contact candidates from search results.',
            emails: [],
            phones: [],
          };
        }
      }

      const normalizeConfidence = (val: unknown): 'High' | 'Medium' | 'Low' => {
        const s = String(val ?? '').trim().toLowerCase();
        if (s === 'high') return 'High';
        if (s === 'low') return 'Low';
        return 'Medium';
      };

      const normalizePhoneType = (val: unknown): 'work' | 'mobile' | 'unknown' => {
        const s = String(val ?? '').trim().toLowerCase();
        if (s.includes('mobile') || s.includes('cell') || s.includes('whatsapp')) return 'mobile';
        if (s.includes('work') || s.includes('office') || s.includes('direct') || s.includes('switchboard')) return 'work';
        return 'unknown';
      };

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
      const seenEmails = new Set<string>();
      const emails: Array<{
        value: string;
        source: string;
        sourceUrl?: string;
        confidence: 'High' | 'Medium' | 'Low';
        note?: string;
      }> = [];

      if (Array.isArray(parsed.emails)) {
        for (const item of parsed.emails) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const value = clampString(obj.value, 180);
          if (!value || !emailRegex.test(value)) continue;
          const key = value.toLowerCase();
          if (seenEmails.has(key)) continue;
          seenEmails.add(key);
          emails.push({
            value,
            source: clampString(obj.source, 100) || 'Web search',
            sourceUrl: toSafeHttpUrl(obj.sourceUrl),
            confidence: normalizeConfidence(obj.confidence),
            note: clampString(obj.note, 220) || undefined,
          });
          if (emails.length >= 6) break;
        }
      }

      const seenPhones = new Set<string>();
      const phones: Array<{
        value: string;
        type: 'work' | 'mobile' | 'unknown';
        source: string;
        sourceUrl?: string;
        confidence: 'High' | 'Medium' | 'Low';
        note?: string;
      }> = [];

      if (Array.isArray(parsed.phones)) {
        for (const item of parsed.phones) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const value = clampString(obj.value, 45);
          const digitCount = value.replace(/\D/g, '').length;
          if (!value || digitCount < 7) continue;
          const key = value.replace(/\D/g, '');
          if (seenPhones.has(key)) continue;
          seenPhones.add(key);
          phones.push({
            value,
            type: normalizePhoneType(obj.type),
            source: clampString(obj.source, 100) || 'Web search',
            sourceUrl: toSafeHttpUrl(obj.sourceUrl),
            confidence: normalizeConfidence(obj.confidence),
            note: clampString(obj.note, 220) || undefined,
          });
          if (phones.length >= 6) break;
        }
      }

      const sources = Array.from(sourcesMap.values()).slice(0, 8);
      const summary =
        clampString(parsed.summary, 400) ||
        (emails.length > 0 || phones.length > 0
          ? `Found ${emails.length} email candidate(s) and ${phones.length} phone candidate(s).`
          : 'No publicly listed email addresses or phone numbers were found.');

      res.json({
        summary,
        emails,
        phones,
        sources,
      });
    } catch (err) {
      const info = extractReadableGeminiError(err);
      const safeStatus = toSafeApiHttpStatus(info.statusCode, info.isTransient);
      console.error('[Contact Enrich Error]', {
        statusCode: safeStatus,
        upstreamStatusCode: info.upstreamStatusCode,
        message: info.message,
      });
      res.status(safeStatus).json({
        error: info.message || 'Failed to enrich contact details.',
        statusCode: safeStatus,
      });
    }
  });

  // Ensure unknown /api/* routes return JSON instead of falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Always return JSON for Multer, body-parser, or unhandled errors on /api/*
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    if (req.path.startsWith('/api')) {
      if (err instanceof MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'Uploaded file exceeds the 12 MB size limit.' });
          return;
        }
        res.status(400).json({ error: `File upload error: ${err.message}` });
        return;
      }

      const anyErr = err as { type?: string; status?: number; message?: string };
      if (anyErr?.type === 'entity.too.large') {
        res.status(413).json({ error: 'Request payload is too large (max 6 MB JSON / 12 MB file).' });
        return;
      }
      if (err instanceof SyntaxError && anyErr?.status === 400) {
        res.status(400).json({ error: 'Malformed JSON request payload.' });
        return;
      }

      const rawStatus = typeof anyErr?.status === 'number' && anyErr.status >= 400 ? anyErr.status : 500;
      const status = toSafeApiHttpStatus(rawStatus, rawStatus === 503);
      res.status(status).json({
        error: anyErr?.message || 'Unexpected server error.',
        statusCode: status,
      });
      return;
    }

    next(err);
  });

  if (!isProduction) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    let viteMiddleware: express.RequestHandler | null = null;
    const viteInitPromise = import('vite')
      .then(({ createServer: createViteServer }) =>
        createViteServer({
          server: {
            middlewareMode: true,
            ...(hmrDisabled ? { hmr: false, ws: false } : { ws: { server: httpServer } }),
          },
          plugins: hmrDisabled
            ? [
                {
                  name: 'disable-vite-client-ws-when-hmr-off',
                  transform(code, id) {
                    if (id.includes('vite/dist/client/client.mjs')) {
                      return code.replace(
                        'transport.connect(createHMRHandler(handleMessage));',
                        '/* HMR disabled: WebSocket transport skipped */'
                      );
                    }
                    return null;
                  },
                },
              ]
            : [],
          appType: 'spa',
        })
      )
      .then((vite) => {
        viteMiddleware = vite.middlewares;
        viteReady = true;
        console.log('Vite development middleware ready.');
      })
      .catch((err) => {
        console.error('Failed to initialize Vite middleware:', err);
      });

    app.use(async (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      if (!viteMiddleware) {
        await viteInitPromise;
      }
      if (viteMiddleware) {
        viteMiddleware(req, res, next);
      } else {
        res.status(503).send('Development bundler failed to initialize. Check server logs.');
      }
    });
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Expertism ATS & CRM server running on http://0.0.0.0:${PORT}`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[Server UnhandledRejection]', reason);
});

startServer().catch((err) => {
  console.error('[Server Fatal Startup Error]', err);
  process.exit(1);
});
