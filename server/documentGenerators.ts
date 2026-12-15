import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

export type DocumentKind = 'formatted_resume' | 'candidate_summary';

export type DocSectionId =
  | 'recruiter_notes'
  | 'summary'
  | 'skills'
  | 'experience'
  | 'education'
  | 'certifications';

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
  layoutStyle?: 'executive' | 'classic' | 'modern_split' | 'compact_brief';
  accentColor?: string;
  fontFamily?: 'sans' | 'serif' | 'editorial';
  headerAlignment?: 'left' | 'center';
  sectionHeadingStyle?: 'underline' | 'shaded_bar' | 'minimal_caps';
  density?: 'compact' | 'standard' | 'spacious';
  skillsLayout?: 'inline_dots' | 'columns';
  agencyBrandName?: string;
  agencySubtitle?: string;
  footerText?: string;
  confidentialityClause?: string;
  includeAgencyHeader?: boolean;
  includeFooter?: boolean;
  includeContactDetails?: boolean;
  includeLocation?: boolean;
  includeIdAndCitizenship?: boolean;
  includeSalaryAndNotice?: boolean;
  useAnonymizedWorkHistory?: boolean;
  includeSummarySection?: boolean;
  includeSkillsSection?: boolean;
  includeExperienceSection?: boolean;
  includeEducation?: boolean;
  includeCertificationsSection?: boolean;
  includeRecruiterNotes?: boolean;
  sectionOrder?: DocSectionId[];
  sectionTitles?: Partial<Record<DocSectionId, string>>;
  targetRole?: string;
  targetCompany?: string;
  customIntro?: string;
  customTagline?: string;
}

const DEFAULT_ORDER: DocSectionId[] = [
  'recruiter_notes',
  'summary',
  'skills',
  'experience',
  'education',
  'certifications',
];

function sanitizeHex(hex?: string, fallback = '1D4ED8'): string {
  if (typeof hex !== 'string') return fallback;
  const match = hex.trim().match(/^#?([0-9A-Fa-f]{6})$/);
  return match ? match[1].toUpperCase() : fallback;
}

function hexToLightTint(hex6: string): string {
  const r = parseInt(hex6.slice(0, 2), 16);
  const g = parseInt(hex6.slice(2, 4), 16);
  const b = parseInt(hex6.slice(4, 6), 16);
  const mix = (c: number) => Math.round(255 * 0.9 + c * 0.1).toString(16).padStart(2, '0').toUpperCase();
  return `${mix(r)}${mix(g)}${mix(b)}`;
}

function hexToRgbNormalized(hex6: string): [number, number, number] {
  const r = parseInt(hex6.slice(0, 2), 16) / 255;
  const g = parseInt(hex6.slice(2, 4), 16) / 255;
  const b = parseInt(hex6.slice(4, 6), 16) / 255;
  return [r, g, b];
}

function resolveOrder(order?: DocSectionId[]): DocSectionId[] {
  const seen = new Set<DocSectionId>();
  const validSet = new Set<DocSectionId>(DEFAULT_ORDER);
  const out: DocSectionId[] = [];
  if (Array.isArray(order)) {
    for (const id of order) {
      if (validSet.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  for (const id of DEFAULT_ORDER) {
    if (!seen.has(id)) out.push(id);
  }
  return out;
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
  const parts = hideSuburb ? [c.city, c.state] : [c.suburb, c.city, c.state];
  const joined = parts.map((p) => (p || '').trim()).filter(Boolean).join(', ');
  return joined || (c.location || '').trim();
}

function resolveDocFont(fontFamily?: DocumentCustomization['fontFamily']): string {
  if (fontFamily === 'serif') return 'Georgia';
  if (fontFamily === 'editorial') return 'Segoe UI';
  return 'Calibri';
}

function resolveHeadingTitle(
  id: DocSectionId,
  customization: DocumentCustomization,
  isSummary: boolean,
  anonymizedMode: boolean
): string {
  const custom = customization.sectionTitles?.[id]?.trim();
  if (custom) return custom;
  switch (id) {
    case 'recruiter_notes':
      return 'Expertism Screening Assessment';
    case 'summary':
      return isSummary ? 'Speculative Candidate Overview' : 'Executive Summary';
    case 'skills':
      return 'Core Skills & Competencies';
    case 'experience':
      return anonymizedMode ? 'Anonymized Sector & Career Experience' : 'Professional Experience';
    case 'education':
      return 'Education & Qualifications';
    case 'certifications':
      return 'Certifications & Languages';
  }
}

export async function generateCandidateDocxBuffer(params: {
  documentType: DocumentKind;
  candidate: DocCandidateInput;
  customization?: DocumentCustomization;
}): Promise<Buffer> {
  const { documentType, candidate, customization = {} } = params;
  const isSummary = documentType === 'candidate_summary';
  const layout =
    customization.layoutStyle || customization.templateStyle || 'executive';
  const defaultHex = layout === 'classic' ? '1E293B' : '1D4ED8';
  const accentHex = sanitizeHex(customization.accentColor, defaultHex);
  const tintHex = hexToLightTint(accentHex);
  const docFont = resolveDocFont(customization.fontFamily);
  const headingStyle = customization.sectionHeadingStyle || 'underline';
  const headerAlign =
    customization.headerAlignment === 'center' ||
    (!customization.headerAlignment && layout === 'classic')
      ? AlignmentType.CENTER
      : AlignmentType.LEFT;

  const density = customization.density || 'standard';
  const spacingScale =
    density === 'compact'
      ? { margin: 720, beforeSec: 180, afterHeading: 65, bodyAfter: 80, bulletAfter: 28, bodySize: 20 }
      : density === 'spacious'
        ? { margin: 1080, beforeSec: 340, afterHeading: 130, bodyAfter: 140, bulletAfter: 56, bodySize: 22 }
        : { margin: 900, beforeSec: 260, afterHeading: 100, bodyAfter: 110, bulletAfter: 40, bodySize: 21 };

  const refCode = candidate.candidateNumber || 'EXP-UNASSIGNED';
  const brandName = (customization.agencyBrandName || 'Expertism').trim();
  const brandSubtitle = (
    customization.agencySubtitle ||
    (isSummary ? 'Speculative Candidate Summary' : 'Formatted Candidate Resume')
  ).trim();

  const makeHeading = (title: string): Paragraph => {
    if (headingStyle === 'shaded_bar') {
      return new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: spacingScale.beforeSec, after: spacingScale.afterHeading },
        shading: { type: ShadingType.CLEAR, fill: tintHex },
        border: {
          left: { style: BorderStyle.SINGLE, size: 18, color: accentHex },
        },
        children: [
          new TextRun({
            text: `  ${title.toUpperCase()}`,
            bold: true,
            size: spacingScale.bodySize,
            color: accentHex,
            font: docFont,
          }),
        ],
      });
    }
    if (headingStyle === 'minimal_caps') {
      return new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: spacingScale.beforeSec, after: spacingScale.afterHeading },
        children: [
          new TextRun({
            text: title.toUpperCase(),
            bold: true,
            size: spacingScale.bodySize - 1,
            color: '0F172A',
            font: docFont,
          }),
        ],
      });
    }
    return new Paragraph({
      heading: HeadingLevel.HEADING_2,
      spacing: { before: spacingScale.beforeSec, after: spacingScale.afterHeading },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 6, color: accentHex },
      },
      children: [
        new TextRun({
          text: title.toUpperCase(),
          bold: true,
          size: spacingScale.bodySize,
          color: accentHex,
          font: docFont,
        }),
      ],
    });
  };

  const children: Array<Paragraph | Table> = [];

  if (customization.includeAgencyHeader !== false) {
    children.push(
      new Paragraph({
        spacing: { after: 140 },
        border: {
          ...(layout === 'modern_split'
            ? { top: { style: BorderStyle.SINGLE, size: 18, color: accentHex } }
            : {}),
          bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
        },
        children: [
          new TextRun({
            text: `${brandName.toUpperCase()} · ${brandSubtitle.toUpperCase()} · REF ${refCode}`,
            bold: true,
            size: 18,
            color: accentHex,
            font: docFont,
          }),
          ...(customization.targetRole || customization.targetCompany
            ? [
                new TextRun({
                  text: `   |   ${[customization.targetRole, customization.targetCompany]
                    .filter(Boolean)
                    .join(' — ')}`,
                  size: 18,
                  color: '64748B',
                  font: docFont,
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
      alignment: headerAlign,
      spacing: { after: 55 },
      children: [
        new TextRun({
          text: displayName,
          bold: true,
          size: density === 'compact' ? 32 : 36,
          color: '0F172A',
          font: docFont,
        }),
      ],
    })
  );

  const headline = customization.customTagline?.trim() || candidate.currentTitle || '';
  if (headline) {
    children.push(
      new Paragraph({
        alignment: headerAlign,
        spacing: { after: 75 },
        children: [
          new TextRun({
            text: headline,
            bold: true,
            size: 24,
            color: accentHex,
            font: docFont,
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
    metaParts.push(`Direct contact & employer identifiers redacted by ${brandName}`);
  }

  if (customization.includeLocation !== false) {
    const loc = buildLocationDisplay(candidate, isSummary);
    if (loc) metaParts.push(loc);
  }

  if (metaParts.length > 0) {
    children.push(
      new Paragraph({
        alignment: headerAlign,
        spacing: { after: 55 },
        children: [
          new TextRun({
            text: metaParts.join('  ·  '),
            size: 19,
            color: '475569',
            font: docFont,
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
        alignment: headerAlign,
        spacing: { after: 140 },
        shading: layout === 'compact_brief' ? { type: ShadingType.CLEAR, fill: tintHex } : undefined,
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
        },
        children: [
          new TextRun({
            text: logisticsParts.join('  ·  '),
            size: 19,
            color: '334155',
            font: docFont,
          }),
        ],
      })
    );
  }

  const anonymizedMode = isSummary || Boolean(customization.useAnonymizedWorkHistory);
  const introBody =
    customization.customIntro?.trim() ||
    (isSummary ? candidate.speculativePitch || candidate.summary : candidate.summary) ||
    '';

  const sectionOrder = resolveOrder(customization.sectionOrder);

  for (const sectionId of sectionOrder) {
    if (sectionId === 'recruiter_notes') {
      if (customization.includeRecruiterNotes && candidate.recruiterNotes) {
        children.push(
          makeHeading(resolveHeadingTitle('recruiter_notes', customization, isSummary, anonymizedMode))
        );
        children.push(
          new Paragraph({
            spacing: { after: spacingScale.bodyAfter },
            shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
            border: {
              left: { style: BorderStyle.SINGLE, size: 12, color: accentHex },
            },
            children: [
              new TextRun({
                text: `  ${candidate.recruiterNotes}`,
                size: spacingScale.bodySize - 1,
                color: '334155',
                font: docFont,
              }),
            ],
          })
        );
      }
      continue;
    }

    if (sectionId === 'summary') {
      if (customization.includeSummarySection !== false && introBody) {
        children.push(
          makeHeading(resolveHeadingTitle('summary', customization, isSummary, anonymizedMode))
        );
        children.push(
          new Paragraph({
            spacing: { after: spacingScale.bodyAfter },
            children: [
              new TextRun({
                text: introBody,
                size: spacingScale.bodySize,
                color: '1E293B',
                font: docFont,
              }),
            ],
          })
        );
      }
      continue;
    }

    if (sectionId === 'skills') {
      const skills = candidate.skills || [];
      if (customization.includeSkillsSection !== false && skills.length > 0) {
        children.push(
          makeHeading(resolveHeadingTitle('skills', customization, isSummary, anonymizedMode))
        );
        if (customization.skillsLayout === 'columns') {
          const cols = 3;
          const rows: TableRow[] = [];
          const noBorder = {
            top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          };
          for (let i = 0; i < skills.length; i += cols) {
            const cells: TableCell[] = [];
            for (let c = 0; c < cols; c++) {
              const skillText = skills[i + c] ? `▪  ${skills[i + c]}` : '';
              cells.push(
                new TableCell({
                  width: { size: 33, type: WidthType.PERCENTAGE },
                  borders: noBorder,
                  children: [
                    new Paragraph({
                      spacing: { after: 30 },
                      children: [
                        new TextRun({
                          text: skillText,
                          size: spacingScale.bodySize - 1,
                          color: '1E293B',
                          font: docFont,
                        }),
                      ],
                    }),
                  ],
                })
              );
            }
            rows.push(new TableRow({ children: cells }));
          }
          children.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: {
                top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
              },
              rows,
            })
          );
        } else {
          children.push(
            new Paragraph({
              spacing: { after: spacingScale.bodyAfter },
              children: [
                new TextRun({
                  text: skills.join('  ·  '),
                  size: spacingScale.bodySize,
                  color: '1E293B',
                  font: docFont,
                }),
              ],
            })
          );
        }
      }
      continue;
    }

    if (sectionId === 'experience') {
      const workEntries = candidate.workHistory || [];
      if (customization.includeExperienceSection !== false && workEntries.length > 0) {
        children.push(
          makeHeading(resolveHeadingTitle('experience', customization, isSummary, anonymizedMode))
        );
        for (const entry of workEntries) {
          const orgLabel = anonymizedMode
            ? `${entry.industry || 'Confidential Sector'} Employer`
            : entry.company || 'Company';

          children.push(
            new Paragraph({
              spacing: { before: 110, after: 40 },
              children: [
                new TextRun({
                  text: entry.role || 'Role',
                  bold: true,
                  size: spacingScale.bodySize + 1,
                  color: '0F172A',
                  font: docFont,
                }),
                new TextRun({
                  text: ` — ${orgLabel}`,
                  size: spacingScale.bodySize,
                  color: '334155',
                  font: docFont,
                }),
                ...(entry.period
                  ? [
                      new TextRun({
                        text: `   (${entry.period})`,
                        size: spacingScale.bodySize - 2,
                        color: '64748B',
                        font: docFont,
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
          for (const bullet of bullets) {
            children.push(
              new Paragraph({
                bullet: { level: 0 },
                spacing: { after: spacingScale.bulletAfter },
                children: [
                  new TextRun({
                    text: bullet,
                    size: spacingScale.bodySize - 1,
                    color: '334155',
                    font: docFont,
                  }),
                ],
              })
            );
          }
        }
      }
      continue;
    }

    if (sectionId === 'education') {
      if (
        customization.includeEducation !== false &&
        candidate.education &&
        candidate.education.length > 0
      ) {
        children.push(
          makeHeading(resolveHeadingTitle('education', customization, isSummary, anonymizedMode))
        );
        for (const edu of candidate.education) {
          const institutionLabel = isSummary ? 'Accredited Tertiary Institution' : edu.institution;
          children.push(
            new Paragraph({
              spacing: { after: 55 },
              children: [
                new TextRun({
                  text: edu.degree || 'Qualification',
                  bold: true,
                  size: spacingScale.bodySize,
                  color: '0F172A',
                  font: docFont,
                }),
                new TextRun({
                  text: ` · ${institutionLabel}${edu.year ? ` (${edu.year})` : ''}`,
                  size: spacingScale.bodySize - 1,
                  color: '475569',
                  font: docFont,
                }),
              ],
            })
          );
        }
      }
      continue;
    }

    if (sectionId === 'certifications') {
      const hasCerts = (candidate.certifications || []).length > 0;
      const hasLangs = (candidate.languages || []).length > 0;
      if (customization.includeCertificationsSection !== false && (hasCerts || hasLangs)) {
        children.push(
          makeHeading(resolveHeadingTitle('certifications', customization, isSummary, anonymizedMode))
        );
        if (hasCerts) {
          children.push(
            new Paragraph({
              spacing: { after: 45 },
              children: [
                new TextRun({
                  text: 'Certifications: ',
                  bold: true,
                  size: spacingScale.bodySize - 1,
                  font: docFont,
                }),
                new TextRun({
                  text: (candidate.certifications || []).join(', '),
                  size: spacingScale.bodySize - 1,
                  color: '334155',
                  font: docFont,
                }),
              ],
            })
          );
        }
        if (hasLangs) {
          children.push(
            new Paragraph({
              spacing: { after: 45 },
              children: [
                new TextRun({
                  text: 'Languages: ',
                  bold: true,
                  size: spacingScale.bodySize - 1,
                  font: docFont,
                }),
                new TextRun({
                  text: (candidate.languages || []).join(', '),
                  size: spacingScale.bodySize - 1,
                  color: '334155',
                  font: docFont,
                }),
              ],
            })
          );
        }
      }
    }
  }

  const confidentiality = (customization.confidentialityClause || '').trim();
  if (confidentiality) {
    children.push(
      new Paragraph({
        spacing: { before: 240, after: 60 },
        border: {
          top: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
        },
        children: [
          new TextRun({
            text: confidentiality,
            italics: true,
            size: 16,
            color: '64748B',
            font: docFont,
          }),
        ],
      })
    );
  }

  const footerCopy = (customization.footerText || '').trim();
  const docFooter =
    customization.includeFooter !== false && footerCopy
      ? {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${footerCopy}   ·   Ref ${refCode}`,
                    size: 16,
                    color: '64748B',
                    font: docFont,
                  }),
                ],
              }),
            ],
          }),
        }
      : undefined;

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: spacingScale.margin,
              right: spacingScale.margin,
              bottom: spacingScale.margin,
              left: spacingScale.margin,
            },
          },
        },
        footers: docFooter,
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
    .replaceAll('\u25AA', '*')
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
  font: 'F1' | 'F2'; // F1 = Regular, F2 = Bold
  size: number;
  spaceAfter: number;
  color?: 'ink' | 'muted' | 'accent';
  ruleBelow?: boolean;
  shaded?: boolean;
  align?: 'left' | 'center';
}

export function generateSimpleCandidatePdfBuffer(params: {
  documentType: DocumentKind;
  candidate: DocCandidateInput;
  customization?: DocumentCustomization;
}): Buffer {
  const { documentType, candidate, customization = {} } = params;
  const isSummary = documentType === 'candidate_summary';
  const layout =
    customization.layoutStyle || customization.templateStyle || 'executive';
  const defaultHex = layout === 'classic' ? '1E293B' : '1D4ED8';
  const accentHex = sanitizeHex(customization.accentColor, defaultHex);
  const [ar, ag, ab] = hexToRgbNormalized(accentHex);
  const accentRg = `${ar.toFixed(3)} ${ag.toFixed(3)} ${ab.toFixed(3)}`;
  const tintRg = `${(0.9 + ar * 0.1).toFixed(3)} ${(0.9 + ag * 0.1).toFixed(3)} ${(0.9 + ab * 0.1).toFixed(3)}`;

  const useSerif = customization.fontFamily === 'serif';
  const headerAlign: 'left' | 'center' =
    customization.headerAlignment === 'center' ||
    (!customization.headerAlignment && layout === 'classic')
      ? 'center'
      : 'left';

  const density = customization.density || 'standard';
  const spaceMul = density === 'compact' ? 0.8 : density === 'spacious' ? 1.2 : 1;

  const refCode = candidate.candidateNumber || 'EXP-UNASSIGNED';
  const brandName = (customization.agencyBrandName || 'Expertism').trim();
  const brandSubtitle = (
    customization.agencySubtitle ||
    (isSummary ? 'Speculative Candidate Summary' : 'Formatted Resume')
  ).trim();
  const headingStyle = customization.sectionHeadingStyle || 'underline';

  const lines: PdfLine[] = [];
  const pushHeading = (title: string) => {
    lines.push({ text: '', font: 'F2', size: 7, spaceAfter: Math.round(5 * spaceMul) });
    lines.push({
      text: title.toUpperCase(),
      font: 'F2',
      size: 10.5,
      spaceAfter: Math.round(7 * spaceMul),
      color: headingStyle === 'minimal_caps' ? 'ink' : 'accent',
      ruleBelow: headingStyle === 'underline',
      shaded: headingStyle === 'shaded_bar',
    });
  };
  const pushBody = (
    text: string,
    size = 9.5,
    maxChars = 88,
    color: PdfLine['color'] = 'ink',
    align: 'left' | 'center' = 'left'
  ) => {
    for (const w of wrapText(text, maxChars)) {
      lines.push({
        text: w,
        font: 'F1',
        size,
        spaceAfter: Math.round(4 * spaceMul),
        color,
        align,
      });
    }
  };

  if (customization.includeAgencyHeader !== false) {
    lines.push({
      text: `${brandName.toUpperCase()} - ${brandSubtitle.toUpperCase()} - REF ${refCode}${
        customization.targetRole || customization.targetCompany
          ? ` | ${[customization.targetRole, customization.targetCompany].filter(Boolean).join(' - ')}`
          : ''
      }`,
      font: 'F2',
      size: 8.5,
      spaceAfter: 9,
      color: 'accent',
      ruleBelow: true,
    });
  }

  lines.push({
    text: isSummary ? `Candidate Reference ${refCode}` : candidate.fullName,
    font: 'F2',
    size: 18,
    spaceAfter: 5,
    color: 'ink',
    align: headerAlign,
  });

  const headline = customization.customTagline?.trim() || candidate.currentTitle || '';
  if (headline) {
    lines.push({
      text: headline,
      font: 'F2',
      size: 11.5,
      spaceAfter: 6,
      color: 'accent',
      align: headerAlign,
    });
  }

  const meta: string[] = [];
  if (!isSummary && customization.includeContactDetails !== false) {
    if (candidate.email) meta.push(candidate.email);
    if (candidate.whatsappPhone) meta.push(`WhatsApp: ${candidate.whatsappPhone}`);
    if (candidate.secondPhone) meta.push(`Alt: ${candidate.secondPhone}`);
    if (candidate.linkedinUrl) meta.push(candidate.linkedinUrl);
  } else if (isSummary) {
    meta.push(`Identity & employer names redacted by ${brandName}`);
  }
  if (customization.includeLocation !== false) {
    const loc = buildLocationDisplay(candidate, isSummary);
    if (loc) meta.push(loc);
  }
  if (candidate.yearsExperience && candidate.yearsExperience > 0) {
    meta.push(`${candidate.yearsExperience} yrs exp`);
  }
  if (customization.includeSalaryAndNotice !== false) {
    if (candidate.noticePeriod) meta.push(`Notice: ${candidate.noticePeriod}`);
    const salaryText = formatRandSalary(candidate.currentSalary, candidate.salaryFrequency);
    if (salaryText) meta.push(`Comp: ${salaryText}`);
  }
  if (customization.includeIdAndCitizenship !== false && candidate.citizenship) {
    meta.push(`Citizenship: ${candidate.citizenship}`);
  }

  if (meta.length > 0) {
    pushBody(meta.join(' | '), 8.8, 94, 'muted', headerAlign);
  }

  const anonymized = isSummary || Boolean(customization.useAnonymizedWorkHistory);
  const intro =
    customization.customIntro?.trim() ||
    (isSummary ? candidate.speculativePitch || candidate.summary : candidate.summary) ||
    '';

  const sectionOrder = resolveOrder(customization.sectionOrder);
  for (const sectionId of sectionOrder) {
    if (sectionId === 'recruiter_notes') {
      if (customization.includeRecruiterNotes && candidate.recruiterNotes) {
        pushHeading(resolveHeadingTitle('recruiter_notes', customization, isSummary, anonymized));
        pushBody(candidate.recruiterNotes, 9.5, 88, 'ink');
      }
      continue;
    }

    if (sectionId === 'summary') {
      if (customization.includeSummarySection !== false && intro) {
        pushHeading(resolveHeadingTitle('summary', customization, isSummary, anonymized));
        pushBody(intro, 9.8, 88, 'ink');
      }
      continue;
    }

    if (sectionId === 'skills') {
      const skills = candidate.skills || [];
      if (customization.includeSkillsSection !== false && skills.length > 0) {
        pushHeading(resolveHeadingTitle('skills', customization, isSummary, anonymized));
        if (customization.skillsLayout === 'columns') {
          for (let i = 0; i < skills.length; i += 3) {
            const rowText = skills
              .slice(i, i + 3)
              .map((s) => `* ${s.padEnd(24, ' ')}`)
              .join('  ');
            pushBody(rowText, 9.2, 92, 'ink');
          }
        } else {
          pushBody(skills.join(' · '), 9.5, 88, 'ink');
        }
      }
      continue;
    }

    if (sectionId === 'experience') {
      if (
        customization.includeExperienceSection !== false &&
        candidate.workHistory &&
        candidate.workHistory.length > 0
      ) {
        pushHeading(resolveHeadingTitle('experience', customization, isSummary, anonymized));
        for (const w of candidate.workHistory) {
          const org = anonymized ? `${w.industry || 'Confidential Sector'} Employer` : w.company;
          lines.push({
            text: `${w.role} - ${org}${w.period ? ` (${w.period})` : ''}`,
            font: 'F2',
            size: 10,
            spaceAfter: Math.round(4 * spaceMul),
            color: 'ink',
          });
          const body = anonymized ? w.anonymizedSummary || w.highlights || '' : w.highlights || '';
          for (const b of splitBullets(body)) {
            pushBody(`* ${b}`, 9.3, 86, 'muted');
          }
          lines.push({ text: '', font: 'F1', size: 5, spaceAfter: Math.round(4 * spaceMul) });
        }
      }
      continue;
    }

    if (sectionId === 'education') {
      if (
        customization.includeEducation !== false &&
        candidate.education &&
        candidate.education.length > 0
      ) {
        pushHeading(resolveHeadingTitle('education', customization, isSummary, anonymized));
        for (const edu of candidate.education) {
          const inst = isSummary ? 'Accredited Tertiary Institution' : edu.institution;
          pushBody(
            `${edu.degree || 'Qualification'} - ${inst}${edu.year ? ` (${edu.year})` : ''}`,
            9.3,
            88,
            'ink'
          );
        }
      }
      continue;
    }

    if (sectionId === 'certifications') {
      const hasCerts = (candidate.certifications || []).length > 0;
      const hasLangs = (candidate.languages || []).length > 0;
      if (customization.includeCertificationsSection !== false && (hasCerts || hasLangs)) {
        pushHeading(resolveHeadingTitle('certifications', customization, isSummary, anonymized));
        if (hasCerts) {
          pushBody(`Certifications: ${(candidate.certifications || []).join(', ')}`, 9.2, 88, 'ink');
        }
        if (hasLangs) {
          pushBody(`Languages: ${(candidate.languages || []).join(', ')}`, 9.2, 88, 'ink');
        }
      }
    }
  }

  const confidentiality = (customization.confidentialityClause || '').trim();
  if (confidentiality) {
    lines.push({ text: '', font: 'F1', size: 6, spaceAfter: 6 });
    pushBody(confidentiality, 8, 96, 'muted');
  }

  // Paginate lines onto US Letter (612 x 792)
  const pages: string[] = [];
  let streamOps: string[] = [];
  let y = 742;
  const leftMargin = 50;
  const contentWidth = 512;
  const footerLine =
    customization.includeFooter !== false && (customization.footerText || '').trim()
      ? `${(customization.footerText || '').trim()} | Ref ${refCode}`
      : '';

  const flushPage = () => {
    if (streamOps.length > 0) {
      if (footerLine) {
        streamOps.push('0.886 0.910 0.941 RG 0.5 w 50 40 m 562 40 l S');
        streamOps.push('0.392 0.455 0.545 rg');
        streamOps.push(`BT /F1 8 Tf 50 26 Td (${pdfEscape(footerLine.slice(0, 100))}) Tj ET`);
      }
      pages.push(streamOps.join('\n'));
      streamOps = [];
    }
    y = 742;
  };

  for (const l of lines) {
    const lineHeight = l.size + l.spaceAfter;
    if (y - lineHeight < 58) {
      flushPage();
    }
    if (l.text) {
      if (l.shaded) {
        streamOps.push(`${tintRg} rg 48 ${(y - 4).toFixed(1)} ${contentWidth + 4} ${(l.size + 7).toFixed(1)} re f`);
      }
      const rgb =
        l.color === 'accent'
          ? accentRg
          : l.color === 'muted'
            ? '0.278 0.333 0.412'
            : '0.059 0.090 0.165';
      streamOps.push(`${rgb} rg`);
      const approxWidth = l.text.length * l.size * 0.48;
      const xPos =
        l.align === 'center' ? Math.max(leftMargin, 306 - approxWidth / 2) : leftMargin;
      streamOps.push(
        `BT /${l.font} ${l.size} Tf ${xPos.toFixed(1)} ${y.toFixed(1)} Td (${pdfEscape(l.text)}) Tj ET`
      );
      if (l.ruleBelow) {
        streamOps.push(`${accentRg} RG 0.7 w ${leftMargin} ${(y - 4).toFixed(1)} m ${leftMargin + contentWidth} ${(y - 4).toFixed(1)} l S`);
      }
    }
    y -= lineHeight;
  }
  flushPage();
  if (pages.length === 0) {
    pages.push('BT /F1 11 Tf 50 740 Td (Expertism Candidate Document) Tj ET');
  }

  const objects: string[] = [];
  const pageIds: number[] = [];

  objects.push('');
  objects.push('');
  objects.push(
    `<< /Type /Font /Subtype /Type1 /BaseFont /${useSerif ? 'Times-Roman' : 'Helvetica'} >>`
  );
  objects.push(
    `<< /Type /Font /Subtype /Type1 /BaseFont /${useSerif ? 'Times-Bold' : 'Helvetica-Bold'} >>`
  );

  for (const content of pages) {
    const pageObjId = objects.length + 1;
    const contentObjId = objects.length + 2;
    pageIds.push(pageObjId);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>`
    );
    objects.push(
      `<< /Length ${Buffer.byteLength(content, 'utf8')} >>\nstream\n${content}\nendstream`
    );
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
