"use client";

import { CalendarClock, History, Sparkles } from "lucide-react";
import { TABULAR_NUMS_CLASS, formatInterestLevel } from "@/lib/domain/format";
import type { AiSuggestion, CallLog } from "@/lib/domain/schemas";
import {
  formatUtcToIstDateTime,
  formatUtcToIstShortDateTime,
} from "@/lib/domain/time";
import { cn } from "@/lib/utils";
import { OutcomeBadge } from "@/components/workspace/badges";

interface CallHistoryTimelineProps {
  callLogs: CallLog[];
  aiSuggestions: AiSuggestion[];
}

function formatSuggestionReviewLabel(suggestion: AiSuggestion): string {
  if (suggestion.reviewStatus === "accepted") return "Approved";
  if (suggestion.reviewStatus === "edited" || suggestion.wasEdited) {
    return "Approved · Edited";
  }
  if (suggestion.reviewStatus === "dismissed") return "Dismissed";
  return "Pending review — not approved";
}

function formatOriginalInterest(suggestion: AiSuggestion): string {
  if (suggestion.aiInterestInsufficient) return "Insufficient evidence";
  if (suggestion.aiInterestLevel) {
    return formatInterestLevel(suggestion.aiInterestLevel);
  }
  return "Unrated";
}

export function CallHistoryTimeline({
  callLogs,
  aiSuggestions,
}: CallHistoryTimelineProps) {
  const ordered = [...callLogs].sort(
    (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
  );

  const suggestionsByCall = new Map<string, AiSuggestion>();
  for (const suggestion of aiSuggestions) {
    if (!suggestionsByCall.has(suggestion.callLogId)) {
      suggestionsByCall.set(suggestion.callLogId, suggestion);
    }
  }

  return (
    <section aria-label="Call history" className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-navy uppercase">
          <History className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
          <span>Call History</span>
        </h3>
        <span
          className={cn(
            "text-[11px] font-medium text-ink-muted",
            TABULAR_NUMS_CLASS,
          )}
        >
          {ordered.length} {ordered.length === 1 ? "entry" : "entries"}
        </span>
      </div>

      {ordered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-surface-muted/40 px-4 py-6 text-center text-xs text-ink-muted">
          No calls recorded yet for this lead.
        </p>
      ) : (
        <ol className="relative space-y-3 border-l border-border pl-4">
          {ordered.map((call) => {
            const suggestion = suggestionsByCall.get(call.id);
            const hasNotes = call.notes.trim().length > 0;

            return (
              <li key={call.id} className="relative">
                <span
                  aria-hidden="true"
                  className="absolute top-2 -left-[21px] h-2.5 w-2.5 rounded-full border-2 border-surface bg-border-strong"
                />
                <div className="rounded-lg border border-border bg-surface p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <OutcomeBadge outcome={call.outcome} />
                    <span
                      className={cn(
                        "text-[11px] text-ink-muted",
                        TABULAR_NUMS_CLASS,
                      )}
                    >
                      {formatUtcToIstDateTime(call.occurredAt)}
                    </span>
                  </div>

                  <p
                    className={cn(
                      "mt-2 text-xs leading-5",
                      hasNotes ? "text-navy" : "italic text-ink-muted",
                    )}
                  >
                    {hasNotes ? call.notes : "No notes recorded"}
                  </p>

                  {call.requestedFollowUpAt ? (
                    <div
                      className={cn(
                        "mt-2 inline-flex items-center gap-1.5 rounded bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent",
                        TABULAR_NUMS_CLASS,
                      )}
                    >
                      <CalendarClock className="h-3 w-3" aria-hidden="true" />
                      <span>
                        Follow-up set:{" "}
                        {formatUtcToIstDateTime(call.requestedFollowUpAt)}
                      </span>
                    </div>
                  ) : null}

                  {suggestion && suggestion.status === "succeeded" ? (
                    <div className="mt-2.5 space-y-1.5 rounded-md border border-border bg-surface-muted/60 px-2.5 py-2 text-[11px] leading-4 text-ink-secondary">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="inline-flex items-center gap-1 font-semibold text-navy">
                          <Sparkles
                            className="h-3 w-3 text-accent"
                            aria-hidden="true"
                          />
                          {suggestion.sourceMode === "mock"
                            ? suggestion.promptVersion.startsWith("seed-")
                              ? "Seeded Mock AI"
                              : "Mock AI"
                            : `Gemini${suggestion.modelName ? ` · ${suggestion.modelName}` : ""}`}
                        </span>
                        <span
                          className={cn(
                            "rounded-full border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap",
                            suggestion.reviewStatus === "pending"
                              ? "border-warm-border bg-warm-bg text-warm-fg"
                              : suggestion.reviewStatus === "dismissed"
                                ? "border-border-strong bg-surface text-ink-secondary"
                                : "border-interested-border bg-interested-bg text-interested-fg",
                          )}
                        >
                          {formatSuggestionReviewLabel(suggestion)}
                        </span>
                      </div>

                      {suggestion.reviewStatus === "dismissed" ? (
                        <p className="text-ink-muted">
                          Original AI: {suggestion.aiSummary}
                        </p>
                      ) : (
                        <p className="text-navy">
                          {suggestion.reviewedSummary ?? suggestion.aiSummary}
                        </p>
                      )}

                      {suggestion.wasEdited ? (
                        <p className="border-t border-border/70 pt-1 text-[10px] text-ink-muted">
                          <strong className="font-medium text-ink-secondary">
                            Original AI:
                          </strong>{" "}
                          {suggestion.aiSummary} ({formatOriginalInterest(suggestion)})
                        </p>
                      ) : (
                        <p className="text-[10px] text-ink-muted">
                          AI interest: {formatOriginalInterest(suggestion)}
                        </p>
                      )}

                      {suggestion.aiFollowUpSourcePhrase ? (
                        <p className="text-[10px] text-ink-muted">
                          Follow-up phrase: &ldquo;
                          {suggestion.aiFollowUpSourcePhrase}&rdquo;
                        </p>
                      ) : null}

                      <p
                        className={cn(
                          "text-[10px] text-ink-muted",
                          TABULAR_NUMS_CLASS,
                        )}
                      >
                        Generated{" "}
                        {formatUtcToIstShortDateTime(suggestion.createdAt)}
                        {suggestion.reviewedAt
                          ? ` · Reviewed ${formatUtcToIstShortDateTime(suggestion.reviewedAt)}`
                          : ""}
                      </p>
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
