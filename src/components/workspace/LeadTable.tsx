"use client";

import { Ban, ChevronRight, Clock, SearchX } from "lucide-react";
import {
  TABULAR_NUMS_CLASS,
  formatInr,
  formatLeadSource,
} from "@/lib/domain/format";
import type { RankedLead } from "@/lib/domain/schemas";
import {
  formatUtcToIstShortDate,
  formatUtcToIstTime,
  isSameIstDay,
} from "@/lib/domain/time";
import { cn } from "@/lib/utils";
import { EmptyState } from "./EmptyState";
import { InterestBadge, StatusBadge } from "./badges";

interface LeadTableProps {
  items: RankedLead[];
  asOfUtc: string;
  selectedLeadId: string | null;
  onSelectLead: (leadId: string) => void;
  onResetFilters: () => void;
}

function QueueBadge({ item }: { item: RankedLead }) {
  if (item.bucket === "excluded") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-ink-muted">
        <Ban className="h-3 w-3" aria-hidden="true" />
        {item.lead.isOptedOut ? "Opted out" : "Excluded"}
      </span>
    );
  }

  if (item.bucket === "upcoming") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-accent">
        <Clock className="h-3 w-3" aria-hidden="true" />
        Scheduled
      </span>
    );
  }

  if (item.callbackTiming === "overdue") {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-full border border-overdue-border bg-overdue-bg px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-overdue-fg",
          TABULAR_NUMS_CLASS,
        )}
      >
        #{item.rankPosition} Overdue
      </span>
    );
  }

  if (item.callbackTiming === "due_now") {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-accent",
          TABULAR_NUMS_CLASS,
        )}
      >
        #{item.rankPosition} Due now
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-ink-secondary",
        TABULAR_NUMS_CLASS,
      )}
    >
      #{item.rankPosition} Queue
    </span>
  );
}

function FollowUpCell({
  followUpUtc,
  asOfUtc,
  callbackTiming,
}: {
  followUpUtc: string | null;
  asOfUtc: string;
  callbackTiming: RankedLead["callbackTiming"];
}) {
  if (followUpUtc === null) {
    return <span className="text-xs text-ink-muted">—</span>;
  }
  const sameDay = isSameIstDay(followUpUtc, asOfUtc);
  const label = sameDay
    ? `Today, ${formatUtcToIstTime(followUpUtc)}`
    : `${formatUtcToIstShortDate(followUpUtc)}, ${formatUtcToIstTime(followUpUtc)}`;

  return (
    <span
      className={cn(
        "text-xs whitespace-nowrap",
        TABULAR_NUMS_CLASS,
        callbackTiming === "overdue"
          ? "font-medium text-overdue-fg"
          : callbackTiming === "upcoming"
            ? "font-medium text-navy"
            : "text-ink-secondary",
      )}
    >
      {label}
    </span>
  );
}

export function LeadTable({
  items,
  asOfUtc,
  selectedLeadId,
  onSelectLead,
  onResetFilters,
}: LeadTableProps) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={SearchX}
        title="No matching leads"
        description="No leads match your current search or filter combination. Adjust filters or reset to see all 35 preview leads."
        actionLabel="Reset filters"
        onAction={onResetFilters}
      />
    );
  }

  return (
    <>
      {/* Desktop Data Table (stacked cards below lg so 768px tablet stays crisp) */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border bg-surface-muted/60 text-[10px] font-semibold tracking-normal text-ink-secondary uppercase min-[1360px]:text-[11px] min-[1360px]:tracking-wide">
              <th scope="col" className="py-2.5 pr-1.5 pl-3.5 whitespace-nowrap min-[1360px]:pr-2 min-[1360px]:pl-4">
                Customer
              </th>
              <th
                scope="col"
                className="px-1.5 py-2.5 text-right whitespace-nowrap min-[1360px]:px-2.5"
                title="Requested loan amount (informational only — never affects ranking)"
              >
                Amount
              </th>
              <th scope="col" className="px-1.5 py-2.5 whitespace-nowrap min-[1360px]:px-2.5">
                Source
              </th>
              <th scope="col" className="px-1.5 py-2.5 whitespace-nowrap min-[1360px]:px-2.5">
                Status
              </th>
              <th scope="col" className="px-1.5 py-2.5 whitespace-nowrap min-[1360px]:px-2.5">
                Interest
              </th>
              <th scope="col" className="px-1.5 py-2.5 whitespace-nowrap min-[1360px]:px-2.5">
                Follow-up
              </th>
              <th scope="col" className="py-2.5 pr-3.5 pl-1.5 whitespace-nowrap min-[1360px]:pr-4 min-[1360px]:pl-2.5">
                Queue
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border text-[13px]">
            {items.map((item) => {
              const { lead } = item;
              const isSelected = lead.id === selectedLeadId;
              const isExcluded = item.bucket === "excluded";

              return (
                <tr
                  key={lead.id}
                  onClick={() => onSelectLead(lead.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectLead(lead.id);
                    }
                  }}
                  tabIndex={0}
                  aria-selected={isSelected}
                  className={cn(
                    "group cursor-pointer transition-colors hover:bg-surface-muted/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
                    isExcluded && "bg-surface-muted/35",
                    isSelected && "bg-accent-soft/65 hover:bg-accent-soft/80",
                  )}
                >
                  <td className="py-2.5 pr-1.5 pl-3.5 whitespace-nowrap min-[1360px]:pr-2 min-[1360px]:pl-4">
                    <div className="flex flex-col">
                      <span
                        className={cn(
                          "text-[12.5px] font-medium whitespace-nowrap min-[1360px]:text-[13px]",
                          isExcluded ? "text-ink-secondary" : "text-navy",
                        )}
                      >
                        {lead.customerName}
                      </span>
                      <span
                        className={cn(
                          "mt-0.5 text-[11px] whitespace-nowrap text-ink-muted",
                          TABULAR_NUMS_CLASS,
                        )}
                      >
                        {lead.phoneMasked}
                      </span>
                    </div>
                  </td>

                  <td
                    className={cn(
                      "px-1.5 py-2.5 text-right text-[12px] font-medium whitespace-nowrap min-[1360px]:px-2.5 min-[1360px]:text-[13px]",
                      TABULAR_NUMS_CLASS,
                      isExcluded ? "text-ink-secondary" : "text-navy",
                    )}
                  >
                    {formatInr(lead.requestedAmountInr)}
                  </td>

                  <td className="px-1.5 py-2.5 text-[11px] whitespace-nowrap text-ink-secondary min-[1360px]:px-2.5 min-[1360px]:text-xs">
                    {formatLeadSource(lead.source)}
                  </td>

                  <td className="px-1.5 py-2.5 whitespace-nowrap min-[1360px]:px-2.5">
                    <StatusBadge status={lead.status} />
                  </td>

                  <td className="px-1.5 py-2.5 whitespace-nowrap min-[1360px]:px-2.5">
                    <InterestBadge
                      status={lead.status}
                      interestLevel={
                        lead.isOptedOut ? null : lead.interestLevel
                      }
                    />
                  </td>

                  <td className="px-1.5 py-2.5 whitespace-nowrap min-[1360px]:px-2.5">
                    <FollowUpCell
                      followUpUtc={lead.nextFollowUpAt}
                      asOfUtc={asOfUtc}
                      callbackTiming={item.callbackTiming}
                    />
                  </td>

                  <td className="py-2.5 pr-3.5 pl-1.5 whitespace-nowrap min-[1360px]:pr-4 min-[1360px]:pl-2.5">
                    <div className="flex items-center justify-between gap-1">
                      <QueueBadge item={item} />
                      <ChevronRight
                        className="hidden h-3.5 w-3.5 text-ink-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 min-[1360px]:block"
                        aria-hidden="true"
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Tablet & Mobile Stacked Card List */}
      <ul className="divide-y divide-border lg:hidden">
        {items.map((item) => {
          const { lead } = item;
          const isSelected = lead.id === selectedLeadId;
          const isExcluded = item.bucket === "excluded";

          return (
            <li key={lead.id}>
              <button
                type="button"
                onClick={() => onSelectLead(lead.id)}
                className={cn(
                  "flex w-full flex-col gap-2 px-4 py-3 text-left transition-colors hover:bg-surface-muted/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
                  isExcluded && "bg-surface-muted/35",
                  isSelected && "bg-accent-soft/65",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p
                      className={cn(
                        "truncate text-sm font-medium",
                        isExcluded ? "text-ink-secondary" : "text-navy",
                      )}
                    >
                      {lead.customerName}
                    </p>
                    <p
                      className={cn(
                        "mt-0.5 text-[11px] text-ink-muted",
                        TABULAR_NUMS_CLASS,
                      )}
                    >
                      {lead.phoneMasked} · {formatLeadSource(lead.source)}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 text-xs font-semibold",
                      TABULAR_NUMS_CLASS,
                      isExcluded ? "text-ink-secondary" : "text-navy",
                    )}
                  >
                    {formatInr(lead.requestedAmountInr)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <QueueBadge item={item} />
                  <StatusBadge status={lead.status} />
                  {!isExcluded && lead.interestLevel !== null ? (
                    <InterestBadge
                      status={lead.status}
                      interestLevel={lead.interestLevel}
                    />
                  ) : null}
                  {lead.nextFollowUpAt !== null ? (
                    <FollowUpCell
                      followUpUtc={lead.nextFollowUpAt}
                      asOfUtc={asOfUtc}
                      callbackTiming={item.callbackTiming}
                    />
                  ) : null}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
