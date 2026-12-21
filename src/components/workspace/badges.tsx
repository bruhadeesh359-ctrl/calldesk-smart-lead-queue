import {
  formatCallOutcome,
  formatInterestLevel,
  formatLeadStatus,
  getActiveDisplayInterest,
} from "@/lib/domain/format";
import type {
  CallOutcome,
  InterestLevel,
  LeadStatus,
} from "@/lib/domain/schemas";
import { cn } from "@/lib/utils";

const BASE_PILL =
  "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap";

const STATUS_STYLES: Record<LeadStatus, { pill: string; dot: string }> = {
  new: {
    pill: "border-border bg-surface-muted text-ink-secondary",
    dot: "bg-ink-muted",
  },
  attempted: {
    pill: "border-warm-border bg-warm-bg text-warm-fg",
    dot: "bg-warm-fg",
  },
  contacted: {
    pill: "border-border-strong bg-surface text-navy",
    dot: "bg-navy",
  },
  callback_scheduled: {
    pill: "border-accent-border bg-accent-soft text-accent",
    dot: "bg-accent",
  },
  interested: {
    pill: "border-interested-border bg-interested-bg text-interested-fg",
    dot: "bg-interested-fg",
  },
  not_interested: {
    pill: "border-border bg-surface-muted text-ink-muted",
    dot: "bg-ink-muted",
  },
};

export function StatusBadge({
  status,
  className,
}: {
  status: LeadStatus;
  className?: string;
}) {
  const style = STATUS_STYLES[status];
  return (
    <span className={cn(BASE_PILL, style.pill, className)}>
      <span
        aria-hidden="true"
        className={cn("h-1.5 w-1.5 rounded-full", style.dot)}
      />
      {formatLeadStatus(status)}
    </span>
  );
}

const INTEREST_STYLES: Record<InterestLevel, string> = {
  hot: "border-hot-border bg-hot-bg text-hot-fg",
  warm: "border-warm-border bg-warm-bg text-warm-fg",
  cold: "border-cold-border bg-cold-bg text-cold-fg",
};

/**
 * Automatically suppresses active interest display for `not_interested` leads
 * so contradictory hot/warm badges never render in active views.
 */
export function InterestBadge({
  status,
  interestLevel,
  className,
}: {
  status?: LeadStatus;
  interestLevel: InterestLevel | null;
  className?: string;
}) {
  const displayLevel = status
    ? getActiveDisplayInterest(status, interestLevel)
    : interestLevel;

  if (displayLevel === null) {
    return (
      <span className={cn("text-xs text-ink-muted", className)} aria-label="No active interest classification">
        —
      </span>
    );
  }

  return (
    <span className={cn(BASE_PILL, INTEREST_STYLES[displayLevel], className)}>
      {formatInterestLevel(displayLevel)}
    </span>
  );
}

const OUTCOME_STYLES: Record<CallOutcome, string> = {
  answered: "border-interested-border bg-interested-bg text-interested-fg",
  no_answer: "border-warm-border bg-warm-bg text-warm-fg",
  call_back: "border-accent-border bg-accent-soft text-accent",
  not_interested: "border-border bg-surface-muted text-ink-muted",
};

export function OutcomeBadge({
  outcome,
  className,
}: {
  outcome: CallOutcome;
  className?: string;
}) {
  return (
    <span className={cn(BASE_PILL, OUTCOME_STYLES[outcome], className)}>
      {formatCallOutcome(outcome)}
    </span>
  );
}
