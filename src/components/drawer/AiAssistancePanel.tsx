"use client";

import {
  AlertCircle,
  Ban,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Info,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useState } from "react";
import type { SaveAiReviewResponseDto } from "@/lib/ai/schemas";
import {
  TABULAR_NUMS_CLASS,
  formatInterestLevel,
} from "@/lib/domain/format";
import type {
  AiSuggestion,
  CallLog,
  InterestLevel,
} from "@/lib/domain/schemas";
import {
  formatUtcToIstDateTime,
  formatUtcToIstShortDateTime,
} from "@/lib/domain/time";
import {
  computeDraftEditFlags,
  createAiReviewDraft,
  requestAiPreview,
  submitAiReview,
  type AiReviewDraft,
} from "@/lib/http/client-ai";
import { cn } from "@/lib/utils";

interface AiAssistancePanelProps {
  leadId: string;
  latestCall: CallLog | null;
  latestSuggestion: AiSuggestion | null;
  onSuggestionSaved: (saved: SaveAiReviewResponseDto) => void;
  onUnauthorized: () => void;
}

const INTEREST_OPTIONS: Array<{
  value: InterestLevel | null;
  label: string;
  activeClass: string;
}> = [
  {
    value: "hot",
    label: "Hot",
    activeClass: "border-hot-border bg-hot-bg text-hot-fg ring-1 ring-hot-border",
  },
  {
    value: "warm",
    label: "Warm",
    activeClass:
      "border-warm-border bg-warm-bg text-warm-fg ring-1 ring-warm-border",
  },
  {
    value: "cold",
    label: "Cold",
    activeClass:
      "border-cold-border bg-cold-bg text-cold-fg ring-1 ring-cold-border",
  },
  {
    value: null,
    label: "Unrated",
    activeClass:
      "border-border-strong bg-surface-muted text-navy ring-1 ring-border-strong",
  },
];

function SourceBadge({
  sourceMode,
  modelName,
  isSeeded,
}: {
  sourceMode: "gemini" | "mock";
  modelName: string | null;
  isSeeded?: boolean;
}) {
  if (sourceMode === "mock") {
    return (
      <span className="inline-flex items-center rounded-full border border-mock-border bg-mock-bg px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-mock-fg">
        {isSeeded ? "Seeded Mock AI" : "Mock AI"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-accent">
      Gemini{modelName ? ` · ${modelName}` : ""}
    </span>
  );
}

function ReviewStatusBadge({
  reviewStatus,
  wasEdited,
}: {
  reviewStatus: AiSuggestion["reviewStatus"];
  wasEdited: boolean;
}) {
  if (reviewStatus === "accepted") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-interested-border bg-interested-bg px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-interested-fg">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Approved
      </span>
    );
  }
  if (reviewStatus === "edited" || wasEdited) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-interested-border bg-interested-bg px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-interested-fg">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Approved · Edited
      </span>
    );
  }
  if (reviewStatus === "dismissed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-muted px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-ink-secondary">
        <Ban className="h-3 w-3" aria-hidden="true" />
        Dismissed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-warm-border bg-warm-bg px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-warm-fg">
      Pending review
    </span>
  );
}

export function AiAssistancePanel({
  leadId,
  latestCall,
  latestSuggestion,
  onSuggestionSaved,
  onUnauthorized,
}: AiAssistancePanelProps) {
  const [draft, setDraft] = useState<AiReviewDraft | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [savingAction, setSavingAction] = useState<"approve" | "dismiss" | null>(
    null,
  );
  const [generateError, setGenerateError] = useState<{
    message: string;
    retryable: boolean;
  } | null>(null);
  const [saveError, setSaveError] = useState<{
    message: string;
    retryable: boolean;
    failedAction: "approve" | "dismiss";
  } | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const hasCall = latestCall !== null;
  const hasEmptyLatestNotes =
    latestCall !== null && latestCall.notes.trim().length === 0;
  const canGenerate = hasCall && !hasEmptyLatestNotes && !isGenerating && savingAction === null;

  const editFlags = draft ? computeDraftEditFlags(draft) : null;

  async function handleGenerate() {
    if (!latestCall || !canGenerate) return;
    setGenerateError(null);
    setSaveError(null);
    setSuccessMessage(null);
    setIsGenerating(true);

    const result = await requestAiPreview(leadId, latestCall.id);
    setIsGenerating(false);

    if (result.unauthorized) {
      onUnauthorized();
      return;
    }

    if (!result.ok || !result.preview) {
      setGenerateError({
        message:
          result.errorMessage ??
          "No usable AI suggestion was generated. Your saved call notes are safe — please retry.",
        retryable: result.retryable,
      });
      return;
    }

    try {
      setDraft(createAiReviewDraft(result.preview));
    } catch {
      setGenerateError({
        message:
          "AI preview did not include a valid review token. Your saved call notes are safe — please retry.",
        retryable: true,
      });
    }
  }

  function handleResetDraftToOriginal() {
    if (!draft || isGenerating || savingAction !== null) return;
    setDraft(createAiReviewDraft(draft.preview));
    setSaveError(null);
  }

  async function handleSave(action: "approve" | "dismiss") {
    if (!draft || savingAction !== null || isGenerating) return;
    setSaveError(null);
    setSuccessMessage(null);
    setSavingAction(action);

    const result = await submitAiReview(leadId, draft, action);
    setSavingAction(null);

    if (result.unauthorized) {
      onUnauthorized();
      return;
    }

    if (!result.ok || !result.saved) {
      // Preserve exact draft (edits + previewToken) on ANY save failure.
      if (result.preservedDraft) {
        setDraft(result.preservedDraft);
      }
      setSaveError({
        message:
          result.errorMessage ??
          "Unable to save AI review right now. Your edits are preserved — please retry.",
        retryable: result.retryable,
        failedAction: action,
      });
      return;
    }

    setDraft(null);
    const saved = result.saved.suggestion;
    const statusLabel =
      saved.reviewStatus === "dismissed"
        ? "Dismissed and archived."
        : saved.wasEdited
          ? "Edited suggestion approved and saved to Supabase."
          : "AI suggestion approved and saved to Supabase.";

    setSuccessMessage(
      result.saved.idempotentReplay
        ? "Review was already saved — duplicate entry avoided."
        : `${statusLabel} Official lead status and callbacks were not changed.`,
    );
    onSuggestionSaved(result.saved);
  }

  return (
    <section
      aria-label="Gemini AI assistance"
      className="rounded-xl border border-border bg-surface p-3.5 sm:p-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-navy uppercase">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span>AI Review</span>
          </h3>
          <p className="mt-0.5 text-[11px] leading-4 text-ink-muted">
            Advisory only — never changes lead status or schedules callbacks.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={!canGenerate}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-3 text-xs font-semibold whitespace-nowrap text-accent transition-colors hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-55"
        >
          {isGenerating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Analyzing...</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{draft ? "Regenerate" : "Generate Suggestion"}</span>
            </>
          )}
        </button>
      </div>

      {/* Empty / Unavailable notes guidance */}
      {!hasCall ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-border bg-surface-muted/40 px-3 py-2.5 text-xs text-ink-secondary">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
          <span>Log a call with notes first to generate an AI suggestion.</span>
        </div>
      ) : hasEmptyLatestNotes ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-border bg-surface-muted/40 px-3 py-2.5 text-xs text-ink-secondary">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
          <span>
            AI analysis is unavailable when the latest call notes are blank (for
            example, an empty <strong>No answer</strong> entry).
          </span>
        </div>
      ) : null}

      {/* Generation Loading Skeleton (stable layout) */}
      {isGenerating && !draft ? (
        <div
          role="status"
          aria-live="polite"
          className="mt-3 space-y-2 rounded-lg border border-border bg-canvas/70 p-3"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-navy">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
            <span>Analyzing latest call notes with grounded validation...</span>
          </div>
          <div className="h-3 w-4/5 animate-pulse rounded bg-surface-muted" />
          <div className="h-3 w-3/5 animate-pulse rounded bg-surface-muted" />
        </div>
      ) : null}

      {/* Generation Error */}
      {generateError ? (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-start justify-between gap-2.5 rounded-lg border border-overdue-border bg-overdue-bg px-3 py-2.5 text-xs text-overdue-fg"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-semibold">
                No usable AI suggestion was generated
              </p>
              <p className="leading-4 opacity-90">{generateError.message}</p>
            </div>
          </div>
          {generateError.retryable && canGenerate ? (
            <button
              type="button"
              onClick={() => void handleGenerate()}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-overdue-border bg-surface px-2.5 text-[11px] font-semibold text-overdue-fg transition-colors hover:bg-overdue-bg/60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-overdue-fg"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Retry</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Saved Confirmation */}
      {successMessage ? (
        <div
          role="status"
          className="mt-3 flex items-start gap-2 rounded-lg border border-interested-border bg-interested-bg px-3 py-2.5 text-xs text-interested-fg"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{successMessage}</span>
        </div>
      ) : null}

      {/* Active Preview: Original AI Audit + Inline Caller Review */}
      {draft ? (
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          {/* Status & Source bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <SourceBadge
                sourceMode={draft.preview.sourceMode}
                modelName={draft.preview.modelName}
              />
              <span className="inline-flex items-center rounded-full border border-warm-border bg-warm-bg px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-warm-fg">
                Not saved yet
              </span>
              {editFlags?.anyEdited ? (
                <span className="inline-flex items-center rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-accent">
                  Edited
                </span>
              ) : null}
            </div>

            {editFlags?.anyEdited ? (
              <button
                type="button"
                onClick={handleResetDraftToOriginal}
                disabled={savingAction !== null || isGenerating}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary hover:bg-surface-muted hover:text-navy disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset edits</span>
              </button>
            ) : null}
          </div>

          {/* Immutable Original AI Output Summary */}
          <div className="space-y-1.5 rounded-lg border border-border bg-canvas/80 px-3 py-2.5 text-[11px] leading-4">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-semibold text-navy">
                Original AI suggestion (immutable on save)
              </span>
              <span
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap",
                  draft.preview.suggestion.interestLevel === "hot"
                    ? "border-hot-border bg-hot-bg text-hot-fg"
                    : draft.preview.suggestion.interestLevel === "warm"
                      ? "border-warm-border bg-warm-bg text-warm-fg"
                      : draft.preview.suggestion.interestLevel === "cold"
                        ? "border-cold-border bg-cold-bg text-cold-fg"
                        : "border-border-strong bg-surface text-ink-secondary",
                )}
              >
                {draft.preview.suggestion.interestLevel ===
                "insufficient_evidence"
                  ? "Insufficient evidence"
                  : `AI: ${formatInterestLevel(draft.preview.suggestion.interestLevel)}`}
              </span>
            </div>

            <p className="text-navy">{draft.preview.suggestion.summary}</p>

            {draft.preview.suggestion.interestEvidence ? (
              <p className="text-ink-secondary">
                <span className="font-medium text-navy">Interest quote:</span>{" "}
                &ldquo;{draft.preview.suggestion.interestEvidence}&rdquo;
              </p>
            ) : null}

            {draft.preview.suggestion.followUpEvidence ? (
              <p className="text-ink-secondary">
                <span className="font-medium text-navy">Follow-up phrase:</span>{" "}
                &ldquo;{draft.preview.suggestion.followUpEvidence}&rdquo;
                {draft.preview.grounding.followUpNeedsManualTime ? (
                  <span className="ml-1 font-medium text-warm-fg">
                    (choose exact date and time manually)
                  </span>
                ) : null}
              </p>
            ) : draft.preview.grounding.followUpDroppedReason ===
              "UNGROUNDED_EVIDENCE" ? (
              <p className="text-warm-fg">
                Proposed follow-up time was dropped because no matching phrase
                appeared in the call notes.
              </p>
            ) : null}

            <p className="text-ink-muted">
              <span className="font-medium text-ink-secondary">Reasoning:</span>{" "}
              {draft.preview.suggestion.reasoning}
            </p>
          </div>

          {/* Inline Caller-Editable Review Fields */}
          <div className="space-y-2.5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`ai-summary-${leadId}`}
                  className="text-[11px] font-medium text-navy"
                >
                  Reviewed summary
                </label>
                {editFlags?.summaryEdited ? (
                  <span className="text-[10px] font-semibold text-accent">
                    Edited
                  </span>
                ) : null}
              </div>
              <textarea
                id={`ai-summary-${leadId}`}
                rows={2}
                maxLength={240}
                value={draft.summary}
                disabled={savingAction !== null || isGenerating}
                onChange={(event) => {
                  const value = event.target.value;
                  setDraft((prev) => (prev ? { ...prev, summary: value } : null));
                  if (saveError && !saveError.retryable) setSaveError(null);
                }}
                className="mt-1 w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-xs leading-4 text-navy transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-navy">
                  Reviewed interest estimate
                </span>
                {editFlags?.interestEdited ? (
                  <span className="text-[10px] font-semibold text-accent">
                    Edited
                  </span>
                ) : null}
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Reviewed interest level">
                {INTEREST_OPTIONS.map((option) => {
                  const isSelected = draft.interestLevel === option.value;
                  return (
                    <button
                      key={option.label}
                      type="button"
                      disabled={savingAction !== null || isGenerating}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setDraft((prev) =>
                          prev
                            ? { ...prev, interestLevel: option.value }
                            : null,
                        );
                        if (saveError && !saveError.retryable) setSaveError(null);
                      }}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60",
                        isSelected
                          ? option.activeClass
                          : "border-border bg-surface text-ink-secondary hover:border-border-strong hover:text-navy",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`ai-action-${leadId}`}
                  className="text-[11px] font-medium text-navy"
                >
                  Reviewed next action{" "}
                  <span className="font-normal text-ink-muted">(optional)</span>
                </label>
                {editFlags?.nextActionEdited ? (
                  <span className="text-[10px] font-semibold text-accent">
                    Edited
                  </span>
                ) : null}
              </div>
              <textarea
                id={`ai-action-${leadId}`}
                rows={2}
                maxLength={280}
                value={draft.nextAction}
                disabled={savingAction !== null || isGenerating}
                onChange={(event) => {
                  const value = event.target.value;
                  setDraft((prev) =>
                    prev ? { ...prev, nextAction: value } : null,
                  );
                  if (saveError && !saveError.retryable) setSaveError(null);
                }}
                placeholder="Leave blank if no specific next step is needed..."
                className="mt-1 w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-xs leading-4 text-navy placeholder:text-ink-muted transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`ai-followup-${leadId}`}
                  className="text-[11px] font-medium text-navy"
                >
                  Reviewed follow-up (IST){" "}
                  <span className="font-normal text-ink-muted">
                    — advisory only
                  </span>
                </label>
                <div className="flex items-center gap-2">
                  {editFlags?.followUpEdited ? (
                    <span className="text-[10px] font-semibold text-accent">
                      Edited
                    </span>
                  ) : null}
                  {draft.followUpIst.length > 0 ? (
                    <button
                      type="button"
                      disabled={savingAction !== null || isGenerating}
                      onClick={() =>
                        setDraft((prev) =>
                          prev
                            ? { ...prev, followUpIst: "", followUpTouched: true }
                            : null,
                        )
                      }
                      className="inline-flex items-center gap-0.5 text-[10px] font-medium text-ink-muted hover:text-navy"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                      Clear
                    </button>
                  ) : null}
                </div>
              </div>
              <input
                id={`ai-followup-${leadId}`}
                type="datetime-local"
                value={draft.followUpIst}
                disabled={savingAction !== null || isGenerating}
                onChange={(event) => {
                  const value = event.target.value;
                  setDraft((prev) =>
                    prev
                      ? { ...prev, followUpIst: value, followUpTouched: true }
                      : null,
                  );
                  if (saveError && !saveError.retryable) setSaveError(null);
                }}
                className={cn(
                  "mt-1 h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-navy transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted",
                  TABULAR_NUMS_CLASS,
                )}
              />
            </div>
          </div>

          {saveError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-overdue-border bg-overdue-bg px-3 py-2 text-xs text-overdue-fg"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <div className="space-y-0.5">
                <p>{saveError.message}</p>
                {saveError.retryable ? (
                  <p className="text-[11px] opacity-85">
                    Your edits and preview token are preserved for safe retry.
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Review Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              disabled={savingAction !== null || isGenerating}
              onClick={() => void handleSave("dismiss")}
              className="inline-flex h-9 items-center justify-center rounded-lg border border-border-strong bg-surface px-3.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-muted hover:text-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingAction === "dismiss"
                ? "Dismissing..."
                : saveError?.failedAction === "dismiss" && saveError.retryable
                  ? "Retry Dismiss"
                  : "Dismiss"}
            </button>

            <button
              type="button"
              disabled={savingAction !== null || isGenerating}
              onClick={() => void handleSave("approve")}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-surface transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingAction === "approve" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Saving...</span>
                </>
              ) : saveError?.failedAction === "approve" && saveError.retryable ? (
                <span>Retry Save</span>
              ) : (
                <span>Approve &amp; Save</span>
              )}
            </button>
          </div>

          {/* Collapsible preview metadata */}
          <details className="group border-t border-border pt-2 text-[11px] text-ink-muted">
            <summary className="flex cursor-pointer list-none items-center gap-1 font-medium hover:text-navy">
              <ChevronDown
                className="h-3 w-3 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
              <span>Preview details</span>
            </summary>
            <dl
              className={cn(
                "mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]",
                TABULAR_NUMS_CLASS,
              )}
            >
              <div>
                <dt className="text-ink-muted">Prompt</dt>
                <dd className="truncate font-medium text-ink-secondary">
                  {draft.preview.promptVersion}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">Latency</dt>
                <dd className="font-medium text-ink-secondary">
                  {draft.preview.latencyMs} ms
                </dd>
              </div>
              {draft.preview.previewExpiresAt ? (
                <div className="col-span-2">
                  <dt className="text-ink-muted">Preview expires</dt>
                  <dd className="font-medium text-ink-secondary">
                    {formatUtcToIstDateTime(draft.preview.previewExpiresAt)}
                  </dd>
                </div>
              ) : null}
            </dl>
          </details>
        </div>
      ) : null}

      {/* Latest Saved Suggestion Summary (shown when not actively editing a draft) */}
      {!draft && latestSuggestion && latestSuggestion.status === "succeeded" ? (
        <div className="mt-3 space-y-2 border-t border-border pt-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-navy">
              Latest saved suggestion
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <SourceBadge
                sourceMode={latestSuggestion.sourceMode}
                modelName={latestSuggestion.modelName}
                isSeeded={latestSuggestion.promptVersion.startsWith("seed-")}
              />
              <ReviewStatusBadge
                reviewStatus={latestSuggestion.reviewStatus}
                wasEdited={latestSuggestion.wasEdited}
              />
            </div>
          </div>

          {latestSuggestion.reviewStatus === "pending" ? (
            <p className="rounded-md border border-warm-border/70 bg-warm-bg/50 px-2.5 py-1.5 text-[11px] text-warm-fg">
              Pending review — not approved yet. Generate a fresh suggestion
              above to review and approve.
            </p>
          ) : null}

          <div className="space-y-1.5 rounded-lg border border-border bg-canvas/70 px-3 py-2.5 text-[11px] leading-4 text-ink-secondary">
            {latestSuggestion.reviewStatus === "dismissed" ? (
              <>
                <p className="font-medium text-ink-secondary">
                  Dismissed by caller. Original AI output retained for audit:
                </p>
                <p className="text-navy">{latestSuggestion.aiSummary}</p>
              </>
            ) : latestSuggestion.reviewedSummary ? (
              <>
                <p className="text-navy">
                  <strong className="font-semibold">
                    {latestSuggestion.wasEdited ? "Approved:" : "Summary:"}
                  </strong>{" "}
                  {latestSuggestion.reviewedSummary}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    <strong className="font-semibold text-navy">
                      Interest:
                    </strong>{" "}
                    {latestSuggestion.reviewedInterestLevel
                      ? formatInterestLevel(latestSuggestion.reviewedInterestLevel)
                      : "Unrated / Insufficient evidence"}
                  </span>
                  {latestSuggestion.reviewedFollowUpAt ? (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 text-accent",
                        TABULAR_NUMS_CLASS,
                      )}
                    >
                      <CalendarClock className="h-3 w-3" aria-hidden="true" />
                      {formatUtcToIstShortDateTime(
                        latestSuggestion.reviewedFollowUpAt,
                      )}
                    </span>
                  ) : null}
                </div>
                {latestSuggestion.reviewedNextAction ? (
                  <p>
                    <strong className="font-semibold text-navy">
                      Next action:
                    </strong>{" "}
                    {latestSuggestion.reviewedNextAction}
                  </p>
                ) : null}
                {latestSuggestion.wasEdited ? (
                  <p className="border-t border-border/80 pt-1.5 text-[11px] text-ink-muted">
                    <strong className="font-medium text-ink-secondary">
                      Original AI:
                    </strong>{" "}
                    {latestSuggestion.aiSummary}
                    {latestSuggestion.aiInterestLevel
                      ? ` · ${formatInterestLevel(latestSuggestion.aiInterestLevel)}`
                      : latestSuggestion.aiInterestInsufficient
                        ? " · Insufficient evidence"
                        : ""}
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <p className="text-navy">{latestSuggestion.aiSummary}</p>
                {latestSuggestion.aiSuggestedAction ? (
                  <p>
                    <strong className="font-semibold text-navy">
                      Next action:
                    </strong>{" "}
                    {latestSuggestion.aiSuggestedAction}
                  </p>
                ) : null}
              </>
            )}

            {latestSuggestion.aiFollowUpSourcePhrase ? (
              <p className="text-ink-muted">
                <span className="font-medium text-ink-secondary">
                  Follow-up phrase:
                </span>{" "}
                &ldquo;{latestSuggestion.aiFollowUpSourcePhrase}&rdquo;
              </p>
            ) : null}
          </div>

          <details className="group text-[10px] text-ink-muted">
            <summary className="flex cursor-pointer list-none items-center gap-1 font-medium hover:text-navy">
              <ChevronDown
                className="h-3 w-3 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
              <span>Audit metadata</span>
            </summary>
            <dl
              className={cn(
                "mt-1 grid grid-cols-2 gap-x-3 gap-y-1",
                TABULAR_NUMS_CLASS,
              )}
            >
              <div>
                <dt>Generated</dt>
                <dd className="font-medium text-ink-secondary">
                  {formatUtcToIstShortDateTime(latestSuggestion.createdAt)}
                </dd>
              </div>
              {latestSuggestion.reviewedAt ? (
                <div>
                  <dt>Reviewed</dt>
                  <dd className="font-medium text-ink-secondary">
                    {formatUtcToIstShortDateTime(latestSuggestion.reviewedAt)}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt>Prompt</dt>
                <dd className="truncate font-medium text-ink-secondary">
                  {latestSuggestion.promptVersion}
                </dd>
              </div>
              {latestSuggestion.latencyMs !== null ? (
                <div>
                  <dt>Latency</dt>
                  <dd className="font-medium text-ink-secondary">
                    {latestSuggestion.latencyMs} ms
                  </dd>
                </div>
              ) : null}
            </dl>
          </details>
        </div>
      ) : null}
    </section>
  );
}
