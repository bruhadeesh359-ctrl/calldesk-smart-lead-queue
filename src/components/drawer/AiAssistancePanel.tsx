"use client";

import { CheckCircle2, Info, RotateCcw, Sparkles } from "lucide-react";
import { useState } from "react";
import type {
  AiSuggestion,
  CallLog,
  InterestLevel,
} from "@/lib/domain/schemas";
import { formatUtcToIstShortDateTime } from "@/lib/domain/time";
import { cn } from "@/lib/utils";

export interface AiPreviewDraft {
  summary: string;
  interestLevel: InterestLevel;
  nextAction: string;
}

interface AiAssistancePanelProps {
  leadName: string;
  latestCall: CallLog | null;
  sampleSuggestion: AiSuggestion | null;
  savedDraft: AiPreviewDraft | null;
  onSaveDraft: (draft: AiPreviewDraft) => void;
  onResetDraft: () => void;
}

const INTEREST_CHOICES: Array<{ value: InterestLevel; label: string; style: string }> = [
  {
    value: "hot",
    label: "Hot",
    style: "border-hot-border bg-hot-bg text-hot-fg ring-1 ring-hot-border",
  },
  {
    value: "warm",
    label: "Warm",
    style: "border-warm-border bg-warm-bg text-warm-fg ring-1 ring-warm-border",
  },
  {
    value: "cold",
    label: "Cold",
    style: "border-cold-border bg-cold-bg text-cold-fg ring-1 ring-cold-border",
  },
];

function buildInitialDraft(
  leadName: string,
  sampleSuggestion: AiSuggestion | null,
  savedDraft: AiPreviewDraft | null,
): AiPreviewDraft {
  if (savedDraft) return savedDraft;
  if (sampleSuggestion?.status === "succeeded") {
    return {
      summary:
        sampleSuggestion.reviewedSummary ?? sampleSuggestion.aiSummary ?? "",
      interestLevel:
        sampleSuggestion.reviewedInterestLevel ??
        sampleSuggestion.aiInterestLevel ??
        "warm",
      nextAction:
        sampleSuggestion.reviewedNextAction ??
        sampleSuggestion.aiSuggestedAction ??
        "",
    };
  }
  return {
    summary: `Sample preview note for ${leadName}: awaiting live Gemini analysis once connected.`,
    interestLevel: "warm",
    nextAction: "Review call notes and confirm the next concrete follow-up step.",
  };
}

export function AiAssistancePanel({
  leadName,
  latestCall,
  sampleSuggestion,
  savedDraft,
  onSaveDraft,
  onResetDraft,
}: AiAssistancePanelProps) {
  const initial = buildInitialDraft(leadName, sampleSuggestion, savedDraft);
  const [summary, setSummary] = useState(initial.summary);
  const [interestLevel, setInterestLevel] = useState<InterestLevel>(
    initial.interestLevel,
  );
  const [nextAction, setNextAction] = useState(initial.nextAction);
  const [feedback, setFeedback] = useState<string | null>(null);

  const hasEmptyLatestNotes =
    latestCall !== null && latestCall.notes.trim().length === 0;

  function handleApply() {
    onSaveDraft({ summary: summary.trim(), interestLevel, nextAction: nextAction.trim() });
    setFeedback(
      "Saved in local preview state only. Official lead status was not modified.",
    );
  }

  function handleReset() {
    onResetDraft();
    const fresh = buildInitialDraft(leadName, sampleSuggestion, null);
    setSummary(fresh.summary);
    setInterestLevel(fresh.interestLevel);
    setNextAction(fresh.nextAction);
    setFeedback(null);
  }

  return (
    <section
      aria-label="Gemini AI assistance preview"
      className="rounded-xl border border-mock-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-navy uppercase">
          <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          <span>Gemini AI Assistance</span>
        </h3>
        <span className="inline-flex items-center gap-1 rounded-full border border-mock-border bg-mock-bg px-2 py-0.5 text-[10px] font-semibold text-mock-fg">
          Static preview · Not connected
        </span>
      </div>

      <p className="mt-2 rounded-lg border border-mock-border/80 bg-mock-bg/70 px-3 py-2 text-[11px] leading-4 text-mock-fg">
        Showing fictional editable sample output — no Gemini API request has
        occurred. AI suggestions never automatically update official lead
        status.
      </p>

      {hasEmptyLatestNotes ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-border bg-surface-muted/70 px-3 py-3 text-xs text-ink-secondary">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
          <span>
            AI assistance is unavailable when the latest call notes are empty
            (e.g., blank <strong>No answer</strong> log).
          </span>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div>
            <label
              htmlFor="ai-preview-summary"
              className="block text-[11px] font-medium text-ink-secondary"
            >
              One-line summary (editable preview)
            </label>
            <input
              id="ai-preview-summary"
              type="text"
              value={summary}
              onChange={(event) => {
                setSummary(event.target.value);
                setFeedback(null);
              }}
              className="mt-1 h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-navy transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div>
            <span className="block text-[11px] font-medium text-ink-secondary">
              Suggested interest level (draft only)
            </span>
            <div className="mt-1 inline-flex gap-1.5">
              {INTEREST_CHOICES.map((choice) => {
                const isSelected = interestLevel === choice.value;
                return (
                  <button
                    key={choice.value}
                    type="button"
                    onClick={() => {
                      setInterestLevel(choice.value);
                      setFeedback(null);
                    }}
                    aria-pressed={isSelected}
                    className={cn(
                      "rounded-full border px-3 py-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                      isSelected
                        ? choice.style
                        : "border-border bg-surface text-ink-secondary hover:bg-surface-muted hover:text-navy",
                    )}
                  >
                    {choice.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="ai-preview-action"
              className="block text-[11px] font-medium text-ink-secondary"
            >
              Suggested next action (editable preview)
            </label>
            <textarea
              id="ai-preview-action"
              rows={2}
              value={nextAction}
              onChange={(event) => {
                setNextAction(event.target.value);
                setFeedback(null);
              }}
              className="mt-1 w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-xs leading-4 text-navy transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15"
            />
          </div>

          {sampleSuggestion?.aiFollowUpSourcePhrase ? (
            <div className="rounded-lg border border-border bg-surface-muted/60 px-3 py-2 text-[11px] leading-4 text-ink-secondary">
              <span className="font-semibold text-navy">
                Sample follow-up phrase from notes:{" "}
              </span>
              &ldquo;{sampleSuggestion.aiFollowUpSourcePhrase}&rdquo;
              {sampleSuggestion.aiSuggestedFollowUpAt ? (
                <span className="mt-0.5 block tabular-nums text-navy">
                  Proposed time:{" "}
                  {formatUtcToIstShortDateTime(
                    sampleSuggestion.aiSuggestedFollowUpAt,
                  )}{" "}
                  <span className="text-ink-muted">
                    — verify before scheduling manually
                  </span>
                </span>
              ) : null}
            </div>
          ) : null}

          {feedback ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-interested-border bg-interested-bg px-3 py-2 text-[11px] text-interested-fg"
            >
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{feedback}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-muted hover:text-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Reset sample</span>
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="inline-flex h-8 items-center rounded-lg border border-border-strong bg-surface px-3 text-xs font-semibold text-navy transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Save Preview Edits
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
