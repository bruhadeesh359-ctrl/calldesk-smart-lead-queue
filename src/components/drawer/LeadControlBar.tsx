"use client";

import { AlertCircle, Ban, ShieldCheck } from "lucide-react";
import type { LeadRecord } from "@/lib/domain/schemas";

interface LeadControlBarProps {
  lead: LeadRecord;
  isUpdating: boolean;
  error: string | null;
  onToggleOptOut: (nextOptOut: boolean) => void;
}

export function LeadControlBar({
  lead,
  isUpdating,
  error,
  onToggleOptOut,
}: LeadControlBarProps) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted/50 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          {lead.isOptedOut ? (
            <>
              <Ban
                className="h-3.5 w-3.5 shrink-0 text-overdue-fg"
                aria-hidden="true"
              />
              <span className="truncate font-medium text-overdue-fg">
                Opted out of contact
                {lead.optOutReason ? ` · ${lead.optOutReason}` : ""}
              </span>
            </>
          ) : (
            <>
              <ShieldCheck
                className="h-3.5 w-3.5 shrink-0 text-interested-fg"
                aria-hidden="true"
              />
              <span className="text-ink-secondary">
                Contact permitted · persisted in Supabase
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          disabled={isUpdating}
          onClick={() => onToggleOptOut(!lead.isOptedOut)}
          className="inline-flex h-7 shrink-0 items-center rounded-md border border-border-strong bg-surface px-2.5 text-[11px] font-medium text-navy transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isUpdating
            ? "Saving..."
            : lead.isOptedOut
              ? "Restore contact"
              : "Mark opted out"}
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-overdue-border bg-overdue-bg px-3 py-2 text-xs text-overdue-fg"
        >
          <AlertCircle
            className="mt-0.5 h-3.5 w-3.5 shrink-0"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      ) : null}
    </div>
  );
}
