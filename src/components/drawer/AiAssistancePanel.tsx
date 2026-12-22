"use client";

import { Info, Sparkles } from "lucide-react";
import { formatInterestLevel } from "@/lib/domain/format";
import type { AiSuggestion, CallLog } from "@/lib/domain/schemas";
import { formatUtcToIstShortDateTime } from "@/lib/domain/time";

interface AiAssistancePanelProps {
  latestCall: CallLog | null;
  latestSuggestion: AiSuggestion | null;
}

export function AiAssistancePanel({
  latestCall,
  latestSuggestion,
}: AiAssistancePanelProps) {
  const hasEmptyLatestNotes =
    latestCall !== null && latestCall.notes.trim().length === 0;

  return (
    <section
      aria-label="Gemini AI assistance status"
      className="rounded-xl border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-navy uppercase">
          <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          <span>Gemini AI Assistance</span>
        </h3>
        <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
          Not connected · Phase 4
        </span>
      </div>

      <p className="mt-2 rounded-lg border border-border bg-surface-muted/60 px-3 py-2 text-[11px] leading-4 text-ink-secondary">
        Live Gemini call-note analysis will be enabled in Phase 4. AI
        suggestions never automatically update official lead status or schedule
        callbacks without caller approval.
      </p>

      {hasEmptyLatestNotes ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-border bg-surface-muted/40 px-3 py-2.5 text-xs text-ink-secondary">
          <Info
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted"
            aria-hidden="true"
          />
          <span>
            AI assistance is unavailable when the latest call notes are empty
            (e.g., blank <strong>No answer</strong> log).
          </span>
        </div>
      ) : null}

      {latestSuggestion && latestSuggestion.status === "succeeded" ? (
        <div className="mt-3 space-y-2.5 rounded-lg border border-border bg-canvas/70 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-semibold text-navy">
              Latest stored suggestion
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-mock-border bg-mock-bg px-2 py-0.5 text-[10px] font-semibold text-mock-fg">
              {latestSuggestion.sourceMode === "mock"
                ? "Seeded Mock AI"
                : "Gemini API"}
            </span>
          </div>

          <div className="space-y-1.5 text-[11px] leading-4 text-ink-secondary">
            <p>
              <strong className="font-semibold text-navy">Summary:</strong>{" "}
              {latestSuggestion.aiSummary}
            </p>
            {latestSuggestion.aiInterestLevel ? (
              <p>
                <strong className="font-semibold text-navy">
                  AI interest estimate:
                </strong>{" "}
                {formatInterestLevel(latestSuggestion.aiInterestLevel)}
              </p>
            ) : null}
            <p>
              <strong className="font-semibold text-navy">Next action:</strong>{" "}
              {latestSuggestion.aiSuggestedAction}
            </p>
            {latestSuggestion.aiFollowUpSourcePhrase ? (
              <p className="rounded border border-border bg-surface px-2.5 py-1.5">
                <strong className="font-semibold text-navy">
                  Source phrase:
                </strong>{" "}
                &ldquo;{latestSuggestion.aiFollowUpSourcePhrase}&rdquo;
                {latestSuggestion.aiSuggestedFollowUpAt ? (
                  <span className="mt-0.5 block tabular-nums text-navy">
                    Proposed time:{" "}
                    {formatUtcToIstShortDateTime(
                      latestSuggestion.aiSuggestedFollowUpAt,
                    )}
                  </span>
                ) : latestSuggestion.followUpNeedsManualTime ? (
                  <span className="mt-0.5 block text-warm-fg">
                    Exact time requires manual caller selection.
                  </span>
                ) : null}
              </p>
            ) : null}
          </div>

          {latestSuggestion.reviewStatus !== "pending" ? (
            <div className="border-t border-border pt-2 text-[11px] leading-4 text-ink-secondary">
              <span className="font-semibold text-navy">
                Caller review ({latestSuggestion.reviewStatus}
                {latestSuggestion.wasEdited ? " · edited" : ""}):
              </span>{" "}
              {latestSuggestion.reviewedSummary ?? "Dismissed by caller"}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
