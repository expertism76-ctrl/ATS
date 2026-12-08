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

async function commitCandidateToFirestore(params: {
  idToken: string;
  ownerId: string;
  candidate: ParsedCandidatePayload;
  sourceFileName: string;
  stage: string;
  assignedJobId: string;
  assignedClientName: string;
  recruiterNotes: string;
}): Promise<{ candidateId: string }> {
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  if (!projectId) {
    throw new Error('Firebase projectId is not configured on the server.');
  }

  const candidateId = `cand_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const activityId = `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const docBase = `projects/${projectId}/databases/${databaseId}/documents`;

  const emptyDocRef = { fileName: '', url: '', sizeBytes: 0, uploadedAt: '' };

  const candidateDocData: Record<string, unknown> = {
    ownerId: params.ownerId,
    candidateNumber: params.candidate.candidateNumber,
    fullName: params.candidate.fullName,
    currentTitle: params.candidate.currentTitle,
    email: params.candidate.email,
    whatsappPhone: params.candidate.whatsappPhone,
    secondPhone: params.candidate.secondPhone,
    linkedinUrl: params.candidate.linkedinUrl,
    githubUrl: params.candidate.githubUrl,
    portfolioUrl: params.candidate.portfolioUrl,
    suburb: params.candidate.suburb,
    city: params.candidate.city,
    state: params.candidate.state,
    location: params.candidate.location,
    citizenship: params.candidate.citizenship,
    passportNumber: params.candidate.passportNumber,
    idNumber: params.candidate.idNumber,
    dateOfBirth: params.candidate.dateOfBirth,
    noticePeriod: params.candidate.noticePeriod,
    currentSalary: params.candidate.currentSalary,
    salaryFrequency: params.candidate.salaryFrequency,
    desiredCompensation: params.candidate.desiredCompensation,
    yearsExperience: params.candidate.yearsExperience,
    summary: params.candidate.summary,
    speculativePitch: params.candidate.speculativePitch,
    skills: params.candidate.skills,
    workHistory: params.candidate.workHistory,
    education: params.candidate.education,
    certifications: params.candidate.certifications,
    languages: params.candidate.languages,
    sourceFileName: clampString(params.sourceFileName, 200),
    stage: params.stage,
    assignedJobId: clampString(params.assignedJobId, 128),
    assignedClientName: clampString(params.assignedClientName, 120),
    recruiterNotes: clampString(params.recruiterNotes, 4000),
    formattedResumeDoc: emptyDocRef,
    candidateSummaryDoc: emptyDocRef,
  };

  const activityDocData: Record<string, unknown> = {
    ownerId: params.ownerId,
    entityType: 'Candidate',
    entityId: candidateId,
    entityName: clampString(params.candidate.fullName, 140),
    actionType: 'CV Parsed',
    summary: clampString(
      `Parsed CV "${params.sourceFileName}" as ${params.candidate.candidateNumber} with anonymized employer summaries`,
      500
    ),
  };

  const commitRes = await fetch(`https://firestore.googleapis.com/v1/${docBase}:commit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: `${docBase}/candidates/${candidateId}`,
            fields: toFirestoreFields(candidateDocData),
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
        {
          update: {
            name: `${docBase}/activities/${activityId}`,
            fields: toFirestoreFields(activityDocData),
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
    }),
  });

  if (!commitRes.ok) {
    const errText = await commitRes.text();
    throw new Error(`Firestore commit failed (${commitRes.status}): ${errText}`);
  }

  return { candidateId };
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
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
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

function extractReadableGeminiError(err: unknown): {
  statusCode: number;
  message: string;
  isTransient: boolean;
} {
  const rawMessage = err instanceof Error ? err.message : String(err || 'Upstream AI service error.');
  let parsedCode = 500;
  let parsedMsg = rawMessage;

  try {
    const maybeObj = JSON.parse(rawMessage) as { error?: { code?: number; message?: string; status?: string } };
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
    lower.includes('econnreset');

  if (parsedCode === 403 || lower.includes('permission_denied') || lower.includes('api_key_invalid')) {
    return {
      statusCode: 500,
      message: 'Gemini API key error. Please check your GEMINI_API_KEY in Settings > Secrets.',
      isTransient: false,
    };
  }

  if (isTransient) {
    return {
      statusCode: 503,
      message: 'AI CV parser is temporarily busy due to high demand. Please retry in a few seconds.',
      isTransient: true,
    };
  }

  return {
    statusCode: parsedCode >= 400 && parsedCode < 600 ? parsedCode : 500,
    message: parsedMsg,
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
}) {
  const attempts: Array<{ model: string; thinkingLevel: ThinkingLevel; delayMs: number }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 0 },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 800 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 400 },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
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
          thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
        },
      });
    } catch (err) {
      lastError = err;
      const info = extractReadableGeminiError(err);
      if (!info.isTransient) {
        throw new HttpStatusError(info.statusCode, info.message);
      }
    }
  }

  const finalInfo = extractReadableGeminiError(lastError);
  throw new HttpStatusError(finalInfo.statusCode, finalInfo.message);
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

  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'expertism-ats-crm' });
  });

  // Backend CV Parsing & Auto-Population Endpoint
  app.post('/api/cv/parse', upload.single('file'), async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
        });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const rawTextInput = typeof body.textContent === 'string' ? body.textContent.trim() : '';
      const file = req.file;

      if (!file && !rawTextInput) {
        res.status(400).json({ error: 'Please upload a CV file (.pdf, .docx, .txt, or image) or paste CV text.' });
        return;
      }

      const fileName = file?.originalname || clampString(body.fileName, 200) || 'pasted-cv.txt';
      const fallbackName = path.basename(fileName, path.extname(fileName)).replace(/[_-]+/g, ' ');

      const contentParts = file
        ? (await extractTextOrPartsFromFile(file)).parts
        : [{ text: `CV DOCUMENT CONTENT (${fileName}):\n\n${rawTextInput}` }];

      const response = await generateJsonWithRetry({
        contents: {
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
        systemInstruction:
          'You are Expertism’s South African & international recruitment CV extraction engine. Extract facts accurately without hallucinating, and write discreet anonymized summaries for speculative client marketing.',
        responseSchema: CV_PARSE_SCHEMA,
      });

      const rawJson = stripMarkdownJsonFences(response.text ?? '{}');
      let parsedObj: Record<string, unknown>;
      try {
        parsedObj = JSON.parse(rawJson) as Record<string, unknown>;
      } catch {
        res.status(502).json({ error: 'CV parser returned malformed JSON output. Please try again.' });
        return;
      }

      const candidate = normalizeParsedCandidate(parsedObj, fallbackName);

      const autoSave = body.autoSave === 'true' || body.autoSave === true;
      const authHeader = req.headers.authorization;
      const idToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const ownerId = clampString(body.ownerId, 128);

      let savedToDatabase = false;
      let candidateId: string | undefined;
      let saveError: string | undefined;

      if (autoSave && idToken && ownerId) {
        const validStages = ['Sourced', 'Screening', 'Submitted', 'Interviewing', 'Offer', 'Placed', 'Archived'];
        const requestedStage = clampString(body.stage, 40);
        const stage = validStages.includes(requestedStage) ? requestedStage : 'Sourced';
        const assignedJobId = clampString(body.assignedJobId, 128);
        const assignedClientName = clampString(body.assignedClientName, 120);
        const recruiterNotes = clampString(body.recruiterNotes, 4000);

        try {
          const saved = await commitCandidateToFirestore({
            idToken,
            ownerId,
            candidate,
            sourceFileName: fileName,
            stage,
            assignedJobId,
            assignedClientName,
            recruiterNotes,
          });
          savedToDatabase = true;
          candidateId = saved.candidateId;
        } catch (err) {
          saveError = err instanceof Error ? err.message : 'Failed to commit parsed candidate to Firestore.';
        }
      }

      res.json({
        candidate,
        candidateId,
        savedToDatabase,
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
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unexpected error while parsing CV.';
      console.error('CV parse error:', err);
      res.status(500).json({ error: message });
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

      const { candidate, targetRole, targetCompany, mode = 'formal' } = (req.body || {}) as {
        candidate?: DocCandidateInput;
        targetRole?: string;
        targetCompany?: string;
        mode?: 'formal' | 'speculative';
      };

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
        res.status(502).json({ error: 'Resume polish returned malformed JSON. Please try again.' });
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
        res.status(err.statusCode).json({ error: err.message });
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
      const { documentType, candidate, customization } = (req.body || {}) as {
        documentType?: DocumentKind;
        candidate?: DocCandidateInput;
        customization?: DocumentCustomization;
      };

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
          candidate?: DocCandidateInput;
          customization?: DocumentCustomization;
        };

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
        } else if (body.autoGenerate && body.candidate) {
          pdfBuffer = generateSimpleCandidatePdfBuffer({
            documentType: docType,
            candidate: body.candidate,
            customization: body.customization,
          });
          const label =
            docType === 'candidate_summary'
              ? `${body.candidate.candidateNumber || 'EXP'}_Candidate_Summary.pdf`
              : `${(body.candidate.fullName || 'Candidate').replace(/[^a-zA-Z0-9_-]+/g, '_')}_Formatted_Resume.pdf`;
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

      const status = typeof anyErr?.status === 'number' && anyErr.status >= 400 ? anyErr.status : 500;
      res.status(status).json({
        error: anyErr?.message || 'Unexpected server error.',
      });
      return;
    }

    next(err);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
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
    });
    app.use(vite.middlewares);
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

startServer();
