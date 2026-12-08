import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  TextRun,
} from 'docx';

export type DocumentKind = 'formatted_resume' | 'candidate_summary';

export interface DocWorkEntry {
  company: string;
  role: string;
  period: string;
  industry?: string;
  highlights?: string;
  anonymizedSummary?: string;
}

export interface DocEducationEntry {
  institution: string;
  degree: string;
  year: string;
}

export interface DocCandidateInput {
  candidateNumber?: string;
  fullName: string;
  currentTitle?: string;
  email?: string;
  whatsappPhone?: string;
  secondPhone?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  portfolioUrl?: string;
  suburb?: string;
  city?: string;
  state?: string;
  location?: string;
  citizenship?: string;
  passportNumber?: string;
  idNumber?: string;
  dateOfBirth?: string;
  noticePeriod?: string;
  currentSalary?: number;
  salaryFrequency?: string;
  desiredCompensation?: string;
  yearsExperience?: number;
  summary?: string;
  speculativePitch?: string;
  skills?: string[];
  workHistory?: DocWorkEntry[];
  education?: DocEducationEntry[];
  certifications?: string[];
  languages?: string[];
  recruiterNotes?: string;
}

export interface DocumentCustomization {
  templateStyle?: 'executive' | 'classic';
  includeAgencyHeader?: boolean;
  includeContactDetails?: boolean;
  includeLocation?: boolean;
  includeIdAndCitizenship?: boolean;
  includeSalaryAndNotice?: boolean;
  useAnonymizedWorkHistory?: boolean;
  includeEducation?: boolean;
  includeRecruiterNotes?: boolean;
  targetRole?: string;
  targetCompany?: string;
  customIntro?: string;
  customTagline?: string;
}

function formatRandSalary(amount?: number, freq?: string): string {
  if (!amount || amount <= 0) return '';
  const formatted = `R ${new Intl.NumberFormat('en-ZA').format(Math.round(amount))}`;
  return freq ? `${formatted} ${freq}` : formatted;
}

function splitBullets(text?: string): string[] {
  if (!text) return [];
  return text
    .split('\n')
    .map((l) => l.replace(/^[•\-*]\s*/, '').trim())
    .filter(Boolean);
}

function buildLocationDisplay(c: DocCandidateInput, hideSuburb = false): string {
  const parts = hideSuburb
    ? [c.city, c.state]
    : [c.suburb, c.city, c.state];
  const joined = parts.map((p) => (p || '').trim()).filter(Boolean).join(', ');
  return joined || (c.location || '').trim();
}

function sectionHeading(title: string, accentHex = '1D4ED8'): Paragraph {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 260, after: 100 },
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
    },
    children: [
      new TextRun({
        text: title.toUpperCase(),
        bold: true,
        size: 20,
        color: accentHex,
        font: 'Calibri',
      }),
    ],
  });
}

export async function generateCandidateDocxBuffer(params: {
  documentType: DocumentKind;
  candidate: DocCandidateInput;
  customization?: DocumentCustomization;
}): Promise<Buffer> {
  const { documentType, candidate, customization = {} } = params;
  const isSummary = documentType === 'candidate_summary';
  const accentHex = customization.templateStyle === 'classic' ? '1E293B' : '1D4ED8';
  const refCode = candidate.candidateNumber || 'EXP-UNASSIGNED';

  const children: Paragraph[] = [];

  if (customization.includeAgencyHeader !== false) {
    children.push(
      new Paragraph({
        spacing: { after: 140 },
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
        },
        children: [
          new TextRun({
            text: isSummary
              ? `EXPERTISM · SPECULATIVE CANDIDATE SUMMARY · REF ${refCode}`
              : `EXPERTISM · FORMATTED CANDIDATE RESUME · REF ${refCode}`,
            bold: true,
            size: 18,
            color: '475569',
            font: 'Calibri',
          }),
          ...(customization.targetRole || customization.targetCompany
            ? [
                new TextRun({
                  text: `   |   ${[customization.targetRole, customization.targetCompany].filter(Boolean).join(' — ')}`,
                  size: 18,
                  color: '64748B',
                  font: 'Calibri',
                }),
              ]
            : []),
        ],
      })
    );
  }

  // Title Header
  const displayName = isSummary ? `Candidate Profile ${refCode}` : candidate.fullName;
  children.push(
    new Paragraph({
      alignment: customization.templateStyle === 'classic' ? AlignmentType.CENTER : AlignmentType.LEFT,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: displayName,
          bold: true,
          size: 36,
          color: '0F172A',
          font: 'Calibri',
        }),
      ],
    })
  );

  const headline = customization.customTagline?.trim() || candidate.currentTitle || '';
  if (headline) {
    children.push(
      new Paragraph({
        alignment: customization.templateStyle === 'classic' ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { after: 80 },
        children: [
          new TextRun({
            text: headline,
            bold: true,
            size: 24,
            color: accentHex,
            font: 'Calibri',
          }),
        ],
      })
    );
  }

  // Contact / Location / Compliance metadata lines
  const metaParts: string[] = [];
  if (!isSummary && customization.includeContactDetails !== false) {
    if (candidate.email) metaParts.push(candidate.email);
    if (candidate.whatsappPhone) metaParts.push(`WhatsApp: ${candidate.whatsappPhone}`);
    if (candidate.secondPhone) metaParts.push(`Alt: ${candidate.secondPhone}`);
    if (candidate.linkedinUrl) metaParts.push(candidate.linkedinUrl);
    if (candidate.githubUrl) metaParts.push(candidate.githubUrl);
    if (candidate.portfolioUrl) metaParts.push(candidate.portfolioUrl);
  } else if (isSummary) {
    metaParts.push('Direct contact & employer identifiers redacted by Expertism');
  }

  if (customization.includeLocation !== false) {
    const loc = buildLocationDisplay(candidate, isSummary);
    if (loc) metaParts.push(loc);
  }

  if (metaParts.length > 0) {
    children.push(
      new Paragraph({
        alignment: customization.templateStyle === 'classic' ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { after: 60 },
        children: [
          new TextRun({
            text: metaParts.join('  ·  '),
            size: 20,
            color: '475569',
            font: 'Calibri',
          }),
        ],
      })
    );
  }

  const logisticsParts: string[] = [];
  if (candidate.yearsExperience && candidate.yearsExperience > 0) {
    logisticsParts.push(`${candidate.yearsExperience} yrs experience`);
  }
  if (customization.includeSalaryAndNotice !== false) {
    if (candidate.noticePeriod) logisticsParts.push(`Notice: ${candidate.noticePeriod}`);
    const salaryText = formatRandSalary(candidate.currentSalary, candidate.salaryFrequency);
    if (salaryText) logisticsParts.push(`Current Comp: ${salaryText}`);
    if (candidate.desiredCompensation) logisticsParts.push(`Target: ${candidate.desiredCompensation}`);
  }
  if (customization.includeIdAndCitizenship !== false) {
    if (candidate.citizenship) logisticsParts.push(`Citizenship: ${candidate.citizenship}`);
    if (!isSummary) {
      if (candidate.idNumber) logisticsParts.push(`ID: ${candidate.idNumber}`);
      if (candidate.passportNumber) logisticsParts.push(`Passport: ${candidate.passportNumber}`);
      if (candidate.dateOfBirth) logisticsParts.push(`DOB: ${candidate.dateOfBirth}`);
    }
  }

  if (logisticsParts.length > 0) {
    children.push(
      new Paragraph({
        alignment: customization.templateStyle === 'classic' ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { after: 140 },
        children: [
          new TextRun({
            text: logisticsParts.join('  ·  '),
            size: 19,
            color: '334155',
            font: 'Calibri',
          }),
        ],
      })
    );
  }

  if (customization.includeRecruiterNotes && candidate.recruiterNotes) {
    children.push(
      new Paragraph({
        spacing: { before: 80, after: 140 },
        shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
        children: [
          new TextRun({
            text: 'Expertism Consultant Assessment: ',
            bold: true,
            size: 20,
            color: '0F172A',
            font: 'Calibri',
          }),
          new TextRun({
            text: candidate.recruiterNotes,
            size: 20,
            color: '334155',
            font: 'Calibri',
          }),
        ],
      })
    );
  }

  // Intro / Summary
  const introBody =
    customization.customIntro?.trim() ||
    (isSummary ? candidate.speculativePitch || candidate.summary : candidate.summary) ||
    '';

  if (introBody) {
    children.push(
      sectionHeading(isSummary ? 'Speculative Candidate Overview' : 'Executive Summary', accentHex)
    );
    children.push(
      new Paragraph({
        spacing: { after: 120 },
        children: [
          new TextRun({
            text: introBody,
            size: 21,
            color: '1E293B',
            font: 'Calibri',
          }),
        ],
      })
    );
  }

  // Core Skills
  if (candidate.skills && candidate.skills.length > 0) {
    children.push(sectionHeading('Core Skills & Competencies', accentHex));
    children.push(
      new Paragraph({
        spacing: { after: 120 },
        children: [
          new TextRun({
            text: candidate.skills.join('  ·  '),
            size: 21,
            color: '1E293B',
            font: 'Calibri',
          }),
        ],
      })
    );
  }

  // Work History
  const workEntries = candidate.workHistory || [];
  if (workEntries.length > 0) {
    const anonymizedMode = isSummary || Boolean(customization.useAnonymizedWorkHistory);
    children.push(
      sectionHeading(
        anonymizedMode ? 'Anonymized Sector & Career Experience' : 'Professional Experience',
        accentHex
      )
    );

    for (const entry of workEntries) {
      const orgLabel = anonymizedMode
        ? `${entry.industry || 'Confidential Sector'} Employer`
        : entry.company || 'Company';

      children.push(
        new Paragraph({
          spacing: { before: 120, after: 40 },
          children: [
            new TextRun({
              text: entry.role || 'Role',
              bold: true,
              size: 22,
              color: '0F172A',
              font: 'Calibri',
            }),
            new TextRun({
              text: ` — ${orgLabel}`,
              size: 21,
              color: '334155',
              font: 'Calibri',
            }),
            ...(entry.period
              ? [
                  new TextRun({
                    text: `   (${entry.period})`,
                    size: 19,
                    color: '64748B',
                    font: 'Calibri',
                  }),
                ]
              : []),
          ],
        })
      );

      const contentText = anonymizedMode
        ? entry.anonymizedSummary || entry.highlights || ''
        : entry.highlights || '';

      const bullets = splitBullets(contentText);
      if (bullets.length > 0) {
        for (const bullet of bullets) {
          children.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 40 },
              children: [
                new TextRun({
                  text: bullet,
                  size: 20,
                  color: '334155',
                  font: 'Calibri',
                }),
              ],
            })
          );
        }
      }
    }
  }

  // Education
  if (customization.includeEducation !== false && candidate.education && candidate.education.length > 0) {
    children.push(sectionHeading('Education & Qualifications', accentHex));
    for (const edu of candidate.education) {
      const institutionLabel = isSummary ? 'Accredited Tertiary Institution' : edu.institution;
      children.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [
            new TextRun({
              text: edu.degree || 'Qualification',
              bold: true,
              size: 21,
              color: '0F172A',
              font: 'Calibri',
            }),
            new TextRun({
              text: ` · ${institutionLabel}${edu.year ? ` (${edu.year})` : ''}`,
              size: 20,
              color: '475569',
              font: 'Calibri',
            }),
          ],
        })
      );
    }
  }

  // Certifications & Languages
  const hasCerts = (candidate.certifications || []).length > 0;
  const hasLangs = (candidate.languages || []).length > 0;
  if (hasCerts || hasLangs) {
    children.push(sectionHeading('Certifications & Languages', accentHex));
    if (hasCerts) {
      children.push(
        new Paragraph({
          spacing: { after: 50 },
          children: [
            new TextRun({ text: 'Certifications: ', bold: true, size: 20, font: 'Calibri' }),
            new TextRun({
              text: (candidate.certifications || []).join(', '),
              size: 20,
              color: '334155',
              font: 'Calibri',
            }),
          ],
        })
      );
    }
    if (hasLangs) {
      children.push(
        new Paragraph({
          spacing: { after: 50 },
          children: [
            new TextRun({ text: 'Languages: ', bold: true, size: 20, font: 'Calibri' }),
            new TextRun({
              text: (candidate.languages || []).join(', '),
              size: 20,
              color: '334155',
              font: 'Calibri',
            }),
          ],
        })
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 900, right: 900, bottom: 900, left: 900 },
          },
        },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

// Pure-TS minimal PDF 1.4 generator so recruiters can always auto-generate & attach
// a valid PDF into either PDF slot (Formatted Resume or Candidate Summary) with zero extra binaries.
function pdfEscape(str: string): string {
  const ascii = str
    .replaceAll('\u2013', '-')
    .replaceAll('\u2014', '-')
    .replaceAll('\u2018', "'")
    .replaceAll('\u2019', "'")
    .replaceAll('\u201C', '"')
    .replaceAll('\u201D', '"')
    .replaceAll('\u2022', '*')
    .replace(/[^\x20-\x7E]/g, ' ');
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      out.push('');
      continue;
    }
    const words = line.split(/\s+/);
    let current = '';
    for (const w of words) {
      if (!current) {
        current = w;
      } else if (current.length + 1 + w.length <= maxChars) {
        current += ` ${w}`;
      } else {
        out.push(current);
        current = w;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

interface PdfLine {
  text: string;
  font: 'F1' | 'F2'; // F1 = Helvetica, F2 = Helvetica-Bold
  size: number;
  spaceAfter: number;
}

export function generateSimpleCandidatePdfBuffer(params: {
  documentType: DocumentKind;
  candidate: DocCandidateInput;
  customization?: DocumentCustomization;
}): Buffer {
  const { documentType, candidate, customization = {} } = params;
  const isSummary = documentType === 'candidate_summary';
  const refCode = candidate.candidateNumber || 'EXP-UNASSIGNED';

  const lines: PdfLine[] = [];
  const pushHeading = (title: string) => {
    lines.push({ text: '', font: 'F2', size: 8, spaceAfter: 4 });
    lines.push({ text: title.toUpperCase(), font: 'F2', size: 11, spaceAfter: 6 });
  };
  const pushBody = (text: string, size = 10, maxChars = 88) => {
    for (const w of wrapText(text, maxChars)) {
      lines.push({ text: w, font: 'F1', size, spaceAfter: 4 });
    }
  };

  lines.push({
    text: isSummary
      ? `EXPERTISM SPECULATIVE CANDIDATE SUMMARY · REF ${refCode}`
      : `EXPERTISM FORMATTED RESUME · REF ${refCode}`,
    font: 'F2',
    size: 9,
    spaceAfter: 10,
  });

  lines.push({
    text: isSummary ? `Candidate Reference ${refCode}` : candidate.fullName,
    font: 'F2',
    size: 18,
    spaceAfter: 6,
  });

  if (candidate.currentTitle) {
    lines.push({ text: candidate.currentTitle, font: 'F2', size: 12, spaceAfter: 6 });
  }

  const meta: string[] = [];
  if (!isSummary && customization.includeContactDetails !== false) {
    if (candidate.email) meta.push(candidate.email);
    if (candidate.whatsappPhone) meta.push(`WhatsApp: ${candidate.whatsappPhone}`);
    if (candidate.secondPhone) meta.push(`Alt: ${candidate.secondPhone}`);
    if (candidate.linkedinUrl) meta.push(candidate.linkedinUrl);
  }
  const loc = buildLocationDisplay(candidate, isSummary);
  if (loc) meta.push(loc);
  if (candidate.noticePeriod) meta.push(`Notice: ${candidate.noticePeriod}`);
  const salaryText = formatRandSalary(candidate.currentSalary, candidate.salaryFrequency);
  if (salaryText) meta.push(`Comp: ${salaryText}`);
  if (candidate.citizenship) meta.push(`Citizenship: ${candidate.citizenship}`);

  if (meta.length > 0) {
    pushBody(meta.join(' | '), 9, 95);
  }

  const intro =
    customization.customIntro?.trim() ||
    (isSummary ? candidate.speculativePitch || candidate.summary : candidate.summary) ||
    '';
  if (intro) {
    pushHeading(isSummary ? 'Speculative Overview' : 'Executive Summary');
    pushBody(intro, 10, 88);
  }

  if (candidate.skills && candidate.skills.length > 0) {
    pushHeading('Core Skills');
    pushBody(candidate.skills.join(' · '), 10, 88);
  }

  if (candidate.workHistory && candidate.workHistory.length > 0) {
    const anonymized = isSummary || Boolean(customization.useAnonymizedWorkHistory);
    pushHeading(anonymized ? 'Anonymized Career History' : 'Professional Experience');
    for (const w of candidate.workHistory) {
      const org = anonymized ? `${w.industry || 'Confidential Sector'} Employer` : w.company;
      lines.push({
        text: `${w.role} - ${org}${w.period ? ` (${w.period})` : ''}`,
        font: 'F2',
        size: 10,
        spaceAfter: 4,
      });
      const body = anonymized ? w.anonymizedSummary || w.highlights || '' : w.highlights || '';
      for (const b of splitBullets(body)) {
        pushBody(`* ${b}`, 9.5, 86);
      }
      lines.push({ text: '', font: 'F1', size: 6, spaceAfter: 4 });
    }
  }

  if (candidate.education && candidate.education.length > 0) {
    pushHeading('Education');
    for (const edu of candidate.education) {
      const inst = isSummary ? 'Accredited Tertiary Institution' : edu.institution;
      pushBody(`${edu.degree || 'Qualification'} - ${inst}${edu.year ? ` (${edu.year})` : ''}`, 9.5, 88);
    }
  }

  // Paginate lines onto US Letter (612 x 792)
  const pages: string[] = [];
  let streamOps: string[] = [];
  let y = 742;

  const flushPage = () => {
    if (streamOps.length > 0) {
      pages.push(streamOps.join('\n'));
      streamOps = [];
    }
    y = 742;
  };

  for (const l of lines) {
    const lineHeight = l.size + l.spaceAfter;
    if (y - lineHeight < 52) {
      flushPage();
    }
    if (l.text) {
      streamOps.push(
        `BT /${l.font} ${l.size} Tf 50 ${y.toFixed(1)} Td (${pdfEscape(l.text)}) Tj ET`
      );
    }
    y -= lineHeight;
  }
  flushPage();
  if (pages.length === 0) {
    pages.push('BT /F1 11 Tf 50 740 Td (Expertism Candidate Document) Tj ET');
  }

  // Assemble PDF objects:
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, then pairs of [Page, Content]
  const objects: string[] = [];
  const pageIds: number[] = [];

  // Placeholder slots 1..4
  objects.push(''); // 1
  objects.push(''); // 2
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 3
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'); // 4

  for (const content of pages) {
    const pageObjId = objects.length + 1;
    const contentObjId = objects.length + 2;
    pageIds.push(pageObjId);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>`
    );
    objects.push(`<< /Length ${Buffer.byteLength(content, 'utf8')} >>\nstream\n${content}\nendstream`);
  }

  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
