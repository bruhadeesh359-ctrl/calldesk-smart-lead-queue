"use client";

import { RotateCcw, Search, X } from "lucide-react";
import {
  TABULAR_NUMS_CLASS,
  formatInterestLevel,
  formatLeadSource,
  formatLeadStatus,
} from "@/lib/domain/format";
import type {
  InterestLevel,
  LeadSource,
  LeadStatus,
} from "@/lib/domain/schemas";
import { cn } from "@/lib/utils";

export type BucketFilter =
  | "all"
  | "actionable"
  | "overdue"
  | "upcoming"
  | "due_today"
  | "excluded";

export interface LeadFilterState {
  search: string;
  bucket: BucketFilter;
  status: LeadStatus | "all";
  source: LeadSource | "all";
  interest: InterestLevel | "all" | "none";
}

interface BucketCounts {
  all: number;
  actionable: number;
  upcoming: number;
  excluded: number;
}

interface LeadTableToolbarProps {
  filters: LeadFilterState;
  counts: BucketCounts;
  visibleCount: number;
  totalCount: number;
  hasActiveFilters: boolean;
  onChange: (patch: Partial<LeadFilterState>) => void;
  onReset: () => void;
}

const ALL_STATUSES: LeadStatus[] = [
  "new",
  "attempted",
  "contacted",
  "callback_scheduled",
  "interested",
  "not_interested",
];

const ALL_SOURCES: LeadSource[] = [
  "website_form",
  "partner_referral",
  "inbound_missed_call",
  "social_campaign",
  "existing_customer",
  "branch_walk_in",
];

const ALL_INTERESTS: InterestLevel[] = ["hot", "warm", "cold"];

const SELECT_CLASSES =
  "h-8 rounded-lg border border-border bg-surface px-2.5 pr-7 text-xs font-medium text-navy transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15";

export function LeadTableToolbar({
  filters,
  counts,
  visibleCount,
  totalCount,
  hasActiveFilters,
  onChange,
  onReset,
}: LeadTableToolbarProps) {
  const bucketTabs: Array<{
    key: BucketFilter;
    label: string;
    count: number;
    activeMatches: BucketFilter[];
  }> = [
    { key: "all", label: "All", count: counts.all, activeMatches: ["all"] },
    {
      key: "actionable",
      label: "Actionable",
      count: counts.actionable,
      activeMatches: ["actionable", "overdue"],
    },
    {
      key: "upcoming",
      label: "Upcoming",
      count: counts.upcoming,
      activeMatches: ["upcoming", "due_today"],
    },
    {
      key: "excluded",
      label: "Excluded",
      count: counts.excluded,
      activeMatches: ["excluded"],
    },
  ];

  return (
    <div className="border-b border-border bg-surface px-4 py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[13px] font-semibold tracking-tight text-navy">
            Today&apos;s Leads
          </h2>
          <p className={cn("mt-0.5 text-[11px] text-ink-muted", TABULAR_NUMS_CLASS)}>
            Showing {visibleCount} of {totalCount} leads
            {filters.bucket === "overdue" ? " · filtered to overdue & due now" : ""}
            {filters.bucket === "due_today" ? " · filtered to due later today (IST)" : ""}
          </p>
        </div>

        {/* Bucket tabs */}
        <div
          role="tablist"
          aria-label="Filter leads by queue bucket"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-surface-muted/70 p-0.5"
        >
          {bucketTabs.map((tab) => {
            const isActive = tab.activeMatches.includes(filters.bucket);
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onChange({ bucket: tab.key })}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
                  isActive
                    ? "bg-surface text-navy shadow-card ring-1 ring-border"
                    : "text-ink-secondary hover:text-navy",
                )}
              >
                <span>{tab.label}</span>
                <span
                  className={cn(
                    "rounded px-1 py-0 text-[10px]",
                    TABULAR_NUMS_CLASS,
                    isActive
                      ? "bg-surface-muted text-navy"
                      : "text-ink-muted",
                  )}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Search & secondary filters */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            value={filters.search}
            onChange={(event) => onChange({ search: event.target.value })}
            placeholder="Search name, source, or last 4 digits..."
            aria-label="Search leads by name, source, or last 4 digits"
            className="h-8 w-full rounded-lg border border-border bg-surface pr-7 pl-8 text-xs text-navy placeholder:text-ink-muted transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15"
          />
          {filters.search.length > 0 ? (
            <button
              type="button"
              onClick={() => onChange({ search: "" })}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-ink-muted hover:bg-surface-muted hover:text-navy"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <select
          aria-label="Filter by lead status"
          value={filters.status}
          onChange={(event) =>
            onChange({ status: event.target.value as LeadStatus | "all" })
          }
          className={SELECT_CLASSES}
        >
          <option value="all">All statuses</option>
          {ALL_STATUSES.map((status) => (
            <option key={status} value={status}>
              {formatLeadStatus(status)}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by lead source"
          value={filters.source}
          onChange={(event) =>
            onChange({ source: event.target.value as LeadSource | "all" })
          }
          className={SELECT_CLASSES}
        >
          <option value="all">All sources</option>
          {ALL_SOURCES.map((source) => (
            <option key={source} value={source}>
              {formatLeadSource(source)}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by interest level"
          value={filters.interest}
          onChange={(event) =>
            onChange({
              interest: event.target.value as InterestLevel | "all" | "none",
            })
          }
          className={SELECT_CLASSES}
        >
          <option value="all">All interest</option>
          {ALL_INTERESTS.map((level) => (
            <option key={level} value={level}>
              {formatInterestLevel(level)}
            </option>
          ))}
          <option value="none">Unrated / None</option>
        </select>

        {hasActiveFilters ? (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-muted hover:text-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Reset</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
