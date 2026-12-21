"use client";

import { ChevronDown, Info } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

const RANKING_RULES = [
  {
    tier: "1",
    title: "Overdue & due-now callbacks",
    detail: "Scheduled time ≤ now (zero grace period). Earliest missed first.",
  },
  {
    tier: "2",
    title: "Interested leads (no callback set)",
    detail: "Hot before warm before cold/unrated interested, then longest waiting.",
  },
  {
    tier: "3",
    title: "New leads",
    detail: "Strict FIFO — oldest created lead first.",
  },
  {
    tier: "4",
    title: "Other eligible leads",
    detail: "Attempted, contacted, or cold leads — longest waiting since contact.",
  },
];

export function RankingExplanation() {
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md py-0.5 text-[11px] font-medium text-accent transition-colors hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
        <span>How ranking &amp; ties work</span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 transition-transform duration-150",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div className="mt-2 rounded-lg border border-border bg-surface-muted/70 p-3 text-[11px] leading-4 text-ink-secondary">
          <ol className="space-y-1.5">
            {RANKING_RULES.map((rule) => (
              <li key={rule.tier} className="flex gap-2">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-surface text-[10px] font-semibold text-navy ring-1 ring-border">
                  {rule.tier}
                </span>
                <div>
                  <span className="font-semibold text-navy">{rule.title}:</span>{" "}
                  {rule.detail}
                </div>
              </li>
            ))}
          </ol>

          <div className="mt-2.5 space-y-1 border-t border-border pt-2">
            <p>
              <span className="font-semibold text-navy">Tie-breaking:</span>{" "}
              Oldest lead creation time first, then stable lead ID.
            </p>
            <p>
              <span className="font-semibold text-navy">Separated &amp; excluded:</span>{" "}
              Future callbacks appear under <em>Scheduled Later</em>. Opted-out
              and not-interested leads are always excluded before ranking.
            </p>
            <p className="font-medium text-navy">
              Requested loan amount is informational only and never affects call
              priority.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
