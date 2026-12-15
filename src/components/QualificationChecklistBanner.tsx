import React from 'react';
import { CheckCircle2, Circle, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  evaluateCandidateQualification,
  type CandidateQualifiableInput,
  type QualificationStepKey,
} from '../utils/candidateQualification';

interface QualificationChecklistBannerProps {
  candidate: CandidateQualifiableInput;
  compact?: boolean;
  onStepClick?: (step: QualificationStepKey) => void;
}

export const QualificationChecklistBanner: React.FC<QualificationChecklistBannerProps> = ({
  candidate,
  compact = false,
  onStepClick,
}) => {
  const evaluation = evaluateCandidateQualification(candidate);
  const isQualified = evaluation.allQualified;

  if (compact) {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg border text-[11px] ${
          isQualified
            ? 'bg-emerald-50/60 border-emerald-200'
            : 'bg-slate-50/80 border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {evaluation.steps.map((step) => {
            const inner = (
              <>
                {step.passed ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <Circle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span
                  className={
                    step.passed ? 'font-medium text-emerald-900' : 'text-slate-500'
                  }
                >
                  {step.label}
                </span>
              </>
            );
            return onStepClick ? (
              <button
                key={step.key}
                type="button"
                title={step.summary}
                onClick={(e) => {
                  e.stopPropagation();
                  onStepClick(step.key);
                }}
                className="inline-flex items-center gap-1 hover:underline focus:outline-none whitespace-nowrap"
              >
                {inner}
              </button>
            ) : (
              <span
                key={step.key}
                title={step.summary}
                className="inline-flex items-center gap-1 whitespace-nowrap"
              >
                {inner}
              </span>
            );
          })}
        </div>

        <div
          className={`inline-flex items-center gap-1 font-semibold font-mono-tabular whitespace-nowrap shrink-0 ${
            isQualified ? 'text-emerald-700' : 'text-slate-600'
          }`}
          title={evaluation.missingSummaryText}
        >
          {isQualified ? (
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          ) : (
            <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
          )}
          <span>
            {evaluation.candidateType} ({evaluation.completedCount}/{evaluation.totalCount})
          </span>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Candidate Qualification Checklist"
      className={`border-b px-6 py-3 no-print ${
        isQualified
          ? 'bg-emerald-50/70 border-emerald-200'
          : 'bg-slate-50 border-slate-200'
      }`}
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 shrink-0">
          {isQualified ? (
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          )}
          <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">
            Qualification Checklist
          </span>
          <span
            className={`text-xs font-semibold font-mono-tabular whitespace-nowrap ${
              isQualified ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            · {evaluation.candidateType} ({evaluation.completedCount}/{evaluation.totalCount})
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 flex-1">
          {evaluation.steps.map((step) => {
            const cardContent = (
              <>
                {step.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <span
                  className={`text-xs truncate ${
                    step.passed ? 'font-semibold text-emerald-950' : 'font-medium text-slate-600'
                  }`}
                >
                  {step.label}
                </span>
              </>
            );
            const sharedClasses = `flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-left transition-colors min-w-0 ${
              step.passed
                ? 'bg-white border-emerald-200 hover:border-emerald-300'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`;

            return onStepClick ? (
              <button
                key={step.key}
                type="button"
                title={step.summary}
                onClick={() => onStepClick(step.key)}
                className={sharedClasses}
              >
                {cardContent}
              </button>
            ) : (
              <div key={step.key} title={step.summary} className={sharedClasses}>
                {cardContent}
              </div>
            );
          })}
        </div>
      </div>

      {!isQualified && (
        <p className="text-[11px] text-slate-600 mt-1.5 truncate" title={evaluation.missingSummaryText}>
          Required to qualify:{' '}
          {evaluation.steps
            .filter((s) => !s.passed)
            .map((s) => `${s.label} (${s.missingDetails[0]})`)
            .join(' · ')}
        </p>
      )}
    </section>
  );
};
