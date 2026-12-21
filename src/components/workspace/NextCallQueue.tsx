"use client";

import {
  ArrowRight,
  ChevronRight,
  Clock,
  PhoneCall,
} from "lucide-react";
import { useState } from "react";
import {
  TABULAR_NUMS_CLASS,
  formatInr,
  formatLeadSource,
} from "@/lib/domain/format";
import type { RankedLead } from "@/lib/domain/schemas";
import { cn } from "@/lib/utils";
import { EmptyState } from "./EmptyState";
import { InterestBadge, StatusBadge } from "./badges";
import { RankingExplanation } from "./RankingExplanation";
import { UpcomingCallbacksSection } from "./UpcomingCallbacksSection";

interface NextCallQueueProps {
  actionable: RankedLead[];
  upcoming: RankedLead[];
  asOfUtc: string;
  selectedLeadId: string | null;
  onSelectLead: (leadId: string) => void;
}

const DEFAULT_VISIBLE_REST = 6;

/**
 * Tightens verbose domain overdue strings for compact queue cards while keeping
 * exact duration, callback date/time, and timezone (`IST` bound with NBSP so it
 * never orphans onto a line by itself).
 */
function formatCompactQueueReason(reason: string): string {
  const overdueMatch =
    /^Overdue callback by (.+?) \(was due (.+?) IST\)$/.exec(reason);
  if (overdueMatch) {
    return `Overdue ${overdueMatch[1]} · ${overdueMatch[2]}\u00a0IST`;
  }
  const dueNowMatch = /^Callback due now \((.+?) IST\)$/.exec(reason);
  if (dueNowMatch) {
    return `Due now · ${dueNowMatch[1]}\u00a0IST`;
  }
  return reason.replace(/ IST$/, "\u00a0IST");
}

export function NextCallQueue({
  actionable,
  upcoming,
  asOfUtc,
  selectedLeadId,
  onSelectLead,
}: NextCallQueueProps) {
  const [showAll, setShowAll] = useState(false);

  const hero = actionable[0] ?? null;
  const rest = actionable.slice(1);
  const visibleRest = showAll ? rest : rest.slice(0, DEFAULT_VISIBLE_REST);
  const hiddenCount = Math.max(0, rest.length - visibleRest.length);

  return (
    <aside
      aria-label="Next best call queue"
      className="flex flex-col gap-4"
    >
      <section className="rounded-xl border border-border bg-surface shadow-card">
        <div className="border-b border-border px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold tracking-tight text-navy">
              Next Best Call
            </h2>
            <span
              className={cn(
                "rounded-full border border-border bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink-secondary",
                TABULAR_NUMS_CLASS,
              )}
            >
              {actionable.length} ready
            </span>
          </div>
          <RankingExplanation />
        </div>

        {hero === null ? (
          <EmptyState
            icon={PhoneCall}
            title="All caught up"
            description="No overdue, interested, new, or eligible leads are waiting right now."
            className="py-8"
          />
        ) : (
          <>
            {/* #1 Priority Hero */}
            <div
              className={cn(
                "relative border-b border-border bg-surface p-4",
                hero.callbackTiming === "overdue"
                  ? "border-l-[3px] border-l-overdue-fg"
                  : hero.callbackTiming === "due_now"
                    ? "border-l-[3px] border-l-accent"
                    : "border-l-[3px] border-l-interested-fg",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={cn(
                    "text-[11px] font-semibold tracking-wide text-ink-secondary uppercase",
                    TABULAR_NUMS_CLASS,
                  )}
                >
                  #{hero.rankPosition} Priority
                </span>

                {hero.callbackTiming === "overdue" ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-overdue-border bg-overdue-bg px-2 py-0.5 text-[11px] font-semibold text-overdue-fg">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    Overdue
                  </span>
                ) : hero.callbackTiming === "due_now" ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    Due now
                  </span>
                ) : (
                  <InterestBadge
                    status={hero.lead.status}
                    interestLevel={hero.lead.interestLevel}
                  />
                )}
              </div>

              <div className="mt-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-[17px] font-semibold tracking-tight text-navy">
                    {hero.lead.customerName}
                  </h3>
                  <p
                    className={cn(
                      "mt-0.5 text-xs text-ink-secondary",
                      TABULAR_NUMS_CLASS,
                    )}
                  >
                    {hero.lead.phoneMasked} · {formatLeadSource(hero.lead.source)}
                  </p>
                </div>
                <span
                  className={cn(
                    "shrink-0 text-sm font-semibold text-navy",
                    TABULAR_NUMS_CLASS,
                  )}
                  title="Requested loan amount (informational only)"
                >
                  {formatInr(hero.lead.requestedAmountInr)}
                </span>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <StatusBadge status={hero.lead.status} />
                {hero.callbackTiming !== null &&
                hero.lead.interestLevel !== null ? (
                  <InterestBadge
                    status={hero.lead.status}
                    interestLevel={hero.lead.interestLevel}
                  />
                ) : null}
              </div>

              <p className="mt-3 rounded-lg border border-border/80 bg-surface-muted/70 px-3 py-2 text-xs leading-4 text-ink-secondary">
                <span className="font-semibold text-navy">Why first: </span>
                {formatCompactQueueReason(hero.primaryReason)}
              </p>

              <button
                type="button"
                onClick={() => onSelectLead(hero.lead.id)}
                className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-surface transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span>Open Lead &amp; Log Call</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* Ranked #2..N */}
            {visibleRest.length > 0 ? (
              <ul className="divide-y divide-border">
                {visibleRest.map((item) => {
                  const isSelected = item.lead.id === selectedLeadId;
                  return (
                    <li key={item.lead.id}>
                      <button
                        type="button"
                        onClick={() => onSelectLead(item.lead.id)}
                        className={cn(
                          "group flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-muted/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
                          isSelected && "bg-accent-soft/60",
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 w-6 shrink-0 text-xs font-semibold text-ink-muted",
                            TABULAR_NUMS_CLASS,
                          )}
                        >
                          #{item.rankPosition}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13px] font-medium text-navy">
                              {item.lead.customerName}
                            </span>
                            {item.callbackTiming === "overdue" ? (
                              <span className="shrink-0 rounded-full border border-overdue-border bg-overdue-bg px-1.5 py-0.5 text-[10px] font-semibold text-overdue-fg">
                                Overdue
                              </span>
                            ) : item.tier === "interested_lead" ? (
                              <InterestBadge
                                status={item.lead.status}
                                interestLevel={item.lead.interestLevel}
                              />
                            ) : (
                              <StatusBadge status={item.lead.status} />
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
                            <span className={TABULAR_NUMS_CLASS}>
                              {item.lead.phoneMasked}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className={cn("font-medium text-ink-secondary", TABULAR_NUMS_CLASS)}>
                              {formatInr(item.lead.requestedAmountInr)}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-4 text-ink-secondary">
                            {formatCompactQueueReason(item.primaryReason)}
                          </p>
                        </div>
                        <ChevronRight
                          className="mt-1 h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-navy"
                          aria-hidden="true"
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {rest.length > DEFAULT_VISIBLE_REST ? (
              <div className="border-t border-border px-4 py-2">
                <button
                  type="button"
                  onClick={() => setShowAll((prev) => !prev)}
                  className="w-full rounded-md py-1 text-center text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {showAll
                    ? "Show top recommendations"
                    : `Show ${hiddenCount} more queued leads`}
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <UpcomingCallbacksSection
        upcoming={upcoming}
        asOfUtc={asOfUtc}
        selectedLeadId={selectedLeadId}
        onSelectLead={onSelectLead}
      />
    </aside>
  );
}
