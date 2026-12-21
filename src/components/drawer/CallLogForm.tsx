"use client";

import {
  AlertCircle,
  Ban,
  CalendarClock,
  CheckCircle2,
  PhoneIncoming,
  PhoneMissed,
  XCircle,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import type { CallOutcome, LeadRecord } from "@/lib/domain/schemas";
import {
  formatUtcToIstInputValue,
  tryParseIstInputToUtc,
} from "@/lib/domain/time";
import { applyCallOutcomeTransition } from "@/lib/domain/transitions";
import { cn } from "@/lib/utils";

interface CallLogFormProps {
  lead: LeadRecord;
  asOfUtc: Date;
  onSavePreviewCall: (input: {
    outcome: CallOutcome;
    notes: string;
    followUpAtUtc: string | null;
    reopenConfirmed: boolean;
  }) => void;
}

const OUTCOME_OPTIONS: Array<{
  value: CallOutcome;
  label: string;
  hint: string;
  icon: typeof PhoneIncoming;
  activeClass: string;
}> = [
  {
    value: "answered",
    label: "Answered",
    hint: "Connected with borrower",
    icon: PhoneIncoming,
    activeClass:
      "border-interested-border bg-interested-bg text-interested-fg ring-1 ring-interested-border",
  },
  {
    value: "no_answer",
    label: "No answer",
    hint: "Notes optional",
    icon: PhoneMissed,
    activeClass:
      "border-warm-border bg-warm-bg text-warm-fg ring-1 ring-warm-border",
  },
  {
    value: "call_back",
    label: "Call back",
    hint: "Future IST time required",
    icon: CalendarClock,
    activeClass:
      "border-accent-border bg-accent-soft text-accent ring-1 ring-accent-border",
  },
  {
    value: "not_interested",
    label: "Not interested",
    hint: "Clears active follow-up",
    icon: XCircle,
    activeClass:
      "border-border-strong bg-surface-muted text-navy ring-1 ring-border-strong",
  },
];

export function CallLogForm({
  lead,
  asOfUtc,
  onSavePreviewCall,
}: CallLogFormProps) {
  const defaultTomorrowIst = formatUtcToIstInputValue(
    new Date(asOfUtc.getTime() + 24 * 60 * 60 * 1000),
  );

  const [outcome, setOutcome] = useState<CallOutcome>("answered");
  const [followUpIst, setFollowUpIst] = useState("");
  const [notes, setNotes] = useState("");
  const [reopenConfirmed, setReopenConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const needsReopen =
    lead.status === "not_interested" && outcome !== "not_interested";

  function handleOutcomeChange(next: CallOutcome) {
    setOutcome(next);
    setError(null);
    setSavedMessage(null);
    if (next === "not_interested") {
      setFollowUpIst("");
    } else if (next === "call_back" && followUpIst.length === 0) {
      setFollowUpIst(defaultTomorrowIst);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSavedMessage(null);

    let followUpAtUtc: string | null = null;
    if (outcome !== "not_interested" && followUpIst.trim().length > 0) {
      followUpAtUtc = tryParseIstInputToUtc(followUpIst);
      if (followUpAtUtc === null) {
        setError("Enter a valid date and time in IST (Asia/Kolkata).");
        return;
      }
    }

    // Validate through the pure Phase 1 domain transition before updating preview state.
    const check = applyCallOutcomeTransition(
      lead,
      {
        outcome,
        notes,
        followUpAtUtc,
        reopenConfirmed,
      },
      asOfUtc,
    );

    if (!check.ok) {
      setError(check.message);
      return;
    }

    onSavePreviewCall({
      outcome,
      notes,
      followUpAtUtc,
      reopenConfirmed,
    });

    setNotes("");
    setFollowUpIst("");
    setReopenConfirmed(false);
    setSavedMessage(
      "Saved locally in preview state — queue & history updated (no database write occurred).",
    );
  }

  if (lead.isOptedOut) {
    return (
      <section
        aria-label="Log call"
        className="rounded-xl border border-overdue-border/70 bg-overdue-bg/50 p-4"
      >
        <div className="flex items-start gap-2.5">
          <Ban
            className="mt-0.5 h-4 w-4 shrink-0 text-overdue-fg"
            aria-hidden="true"
          />
          <div>
            <h3 className="text-xs font-semibold text-overdue-fg">
              Call logging disabled — Lead opted out
            </h3>
            <p className="mt-1 text-xs leading-4 text-ink-secondary">
              Opted-out leads are excluded from recommendations and cannot have
              new calls logged unless contact permission is explicitly restored
              above.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Log call"
      className="rounded-xl border border-border bg-surface p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-navy uppercase">
          Log Call
        </h3>
        <span className="text-[11px] text-ink-muted">Preview state only</span>
      </div>

      <form onSubmit={handleSubmit} className="mt-2.5 space-y-2.5" noValidate>
        {/* 4 Required Outcomes */}
        <fieldset>
          <legend className="sr-only">Call outcome</legend>
          <div className="grid grid-cols-2 gap-2">
            {OUTCOME_OPTIONS.map((option) => {
              const Icon = option.icon;
              const isSelected = outcome === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => handleOutcomeChange(option.value)}
                  aria-pressed={isSelected}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                    isSelected
                      ? option.activeClass
                      : "border-border bg-surface text-ink-secondary hover:border-border-strong hover:bg-surface-muted/60 hover:text-navy",
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold leading-4">
                      {option.label}
                    </div>
                    <div className="truncate text-[10px] leading-3 opacity-80">
                      {option.hint}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Follow-up IST datetime */}
        <div>
          <label
            htmlFor="preview-followup-ist"
            className="flex items-center justify-between text-xs font-medium text-navy"
          >
            <span>Follow-up date &amp; time (IST)</span>
            <span className="text-[11px] font-normal text-ink-muted">
              {outcome === "call_back"
                ? "Required (future)"
                : outcome === "not_interested"
                  ? "Disabled"
                  : "Optional — clears old callback if blank"}
            </span>
          </label>
          <input
            id="preview-followup-ist"
            type="datetime-local"
            value={followUpIst}
            disabled={outcome === "not_interested"}
            onChange={(event) => {
              setFollowUpIst(event.target.value);
              setError(null);
            }}
            className="mt-1 h-9 w-full rounded-lg border border-border bg-surface px-3 text-xs text-navy tabular-nums transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-muted"
          />
        </div>

        {/* Rough call notes */}
        <div>
          <label
            htmlFor="preview-call-notes"
            className="flex items-center justify-between text-xs font-medium text-navy"
          >
            <span>Call notes</span>
            <span className="text-[11px] font-normal text-ink-muted">
              {outcome === "no_answer"
                ? "Optional for No answer"
                : "Required"}
            </span>
          </label>
          <textarea
            id="preview-call-notes"
            rows={2}
            value={notes}
            onChange={(event) => {
              setNotes(event.target.value);
              setError(null);
              setSavedMessage(null);
            }}
            placeholder={
              outcome === "no_answer"
                ? "Optional — e.g. rang twice, no voicemail..."
                : "Enter brief rough notes from the conversation..."
            }
            className="mt-1 w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-xs leading-5 text-navy placeholder:text-ink-muted transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15"
          />
        </div>

        {needsReopen ? (
          <label className="flex items-start gap-2 rounded-lg border border-warm-border bg-warm-bg/70 px-3 py-2 text-xs text-warm-fg">
            <input
              type="checkbox"
              checked={reopenConfirmed}
              onChange={(event) => {
                setReopenConfirmed(event.target.checked);
                setError(null);
              }}
              className="mt-0.5 h-3.5 w-3.5 accent-accent"
            />
            <span>
              Confirm reopening this <strong>Not Interested</strong> lead based
              on the caller&apos;s request.
            </span>
          </label>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-overdue-border bg-overdue-bg px-3 py-2 text-xs text-overdue-fg"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        {savedMessage ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-interested-border bg-interested-bg px-3 py-2 text-xs text-interested-fg"
          >
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{savedMessage}</span>
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-0.5">
          <button
            type="submit"
            className="inline-flex h-9 items-center justify-center rounded-lg bg-accent px-4 text-xs font-semibold text-surface transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Save Call (Preview)
          </button>
        </div>
      </form>
    </section>
  );
}
