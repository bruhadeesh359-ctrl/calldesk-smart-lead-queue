"use client";

import { CalendarClock, ChevronRight } from "lucide-react";
import { TABULAR_NUMS_CLASS, formatInr } from "@/lib/domain/format";
import type { RankedLead } from "@/lib/domain/schemas";
import {
  formatUtcToIstShortDate,
  formatUtcToIstTime,
  isSameIstDay,
} from "@/lib/domain/time";
import { cn } from "@/lib/utils";
import { StatusBadge } from "./badges";

interface UpcomingCallbacksSectionProps {
  upcoming: RankedLead[];
  asOfUtc: string;
  selectedLeadId: string | null;
  onSelectLead: (leadId: string) => void;
}

export function UpcomingCallbacksSection({
  upcoming,
  asOfUtc,
  selectedLeadId,
  onSelectLead,
}: UpcomingCallbacksSectionProps) {
  return (
    <section
      aria-label="Scheduled later callbacks"
      className="rounded-xl border border-border bg-surface shadow-card"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-navy">
            <CalendarClock
              className="h-4 w-4 text-accent"
              aria-hidden="true"
            />
            <span>Scheduled Later</span>
          </h2>
          <p className="mt-0.5 text-[11px] text-ink-muted">
            Future callbacks — separate from due-now queue
          </p>
        </div>
        <span
          className={cn(
            "rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent",
            TABULAR_NUMS_CLASS,
          )}
        >
          {upcoming.length}
        </span>
      </div>

      {upcoming.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-ink-muted">
          No upcoming callbacks scheduled.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {upcoming.map((item) => {
            const { lead } = item;
            const followUp = lead.nextFollowUpAt!;
            const sameDay = isSameIstDay(followUp, asOfUtc);
            const isSelected = lead.id === selectedLeadId;

            return (
              <li key={lead.id}>
                <button
                  type="button"
                  onClick={() => onSelectLead(lead.id)}
                  className={cn(
                    "group flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-muted/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
                    isSelected && "bg-accent-soft/60",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap",
                          TABULAR_NUMS_CLASS,
                          sameDay
                            ? "bg-accent-soft text-accent"
                            : "bg-surface-muted text-ink-secondary",
                        )}
                      >
                        {sameDay
                          ? `Today · ${formatUtcToIstTime(followUp)}`
                          : `${formatUtcToIstShortDate(followUp)} · ${formatUtcToIstTime(followUp)}`}
                      </span>
                      <span className="truncate text-[13px] font-medium text-navy">
                        {lead.customerName}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-muted">
                      <span className={TABULAR_NUMS_CLASS}>
                        {lead.phoneMasked}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={cn("font-medium text-ink-secondary", TABULAR_NUMS_CLASS)}>
                        {formatInr(lead.requestedAmountInr)}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusBadge status={lead.status} className="hidden sm:inline-flex xl:hidden" />
                    <ChevronRight
                      className="h-3.5 w-3.5 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-navy"
                      aria-hidden="true"
                    />
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
