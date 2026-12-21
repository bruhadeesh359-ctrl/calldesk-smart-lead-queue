"use client";

import { TABULAR_NUMS_CLASS } from "@/lib/domain/format";
import { cn } from "@/lib/utils";

export type OverviewFilterKey = "overdue" | "due_today" | "actionable" | "excluded";

export interface DailyOverviewMetrics {
  overdueCallbacks: number;
  dueLaterToday: number;
  actionableLeads: number;
  callsLoggedToday: number;
  excludedLeads: number;
}

interface DailyOverviewStripProps {
  metrics: DailyOverviewMetrics;
  activeMetricFilter: OverviewFilterKey | null;
  onSelectFilter: (filter: OverviewFilterKey) => void;
}

interface MetricCellConfig {
  key: OverviewFilterKey | "calls_today";
  label: string;
  sublabel: string;
  value: number;
  valueClass: string;
  dotClass: string;
  interactive: boolean;
}

export function DailyOverviewStrip({
  metrics,
  activeMetricFilter,
  onSelectFilter,
}: DailyOverviewStripProps) {
  const cells: MetricCellConfig[] = [
    {
      key: "overdue",
      label: "Overdue callbacks",
      sublabel: "Past or due now",
      value: metrics.overdueCallbacks,
      valueClass:
        metrics.overdueCallbacks > 0 ? "text-overdue-fg" : "text-navy",
      dotClass:
        metrics.overdueCallbacks > 0 ? "bg-overdue-fg" : "bg-border-strong",
      interactive: true,
    },
    {
      key: "due_today",
      label: "Due later today",
      sublabel: "Scheduled today (IST)",
      value: metrics.dueLaterToday,
      valueClass: "text-accent",
      dotClass: "bg-accent",
      interactive: true,
    },
    {
      key: "actionable",
      label: "Actionable leads",
      sublabel: "Ready in queue",
      value: metrics.actionableLeads,
      valueClass: "text-navy",
      dotClass: "bg-navy",
      interactive: true,
    },
    {
      key: "calls_today",
      label: "Calls logged today",
      sublabel: "Recorded today (IST)",
      value: metrics.callsLoggedToday,
      valueClass: "text-interested-fg",
      dotClass: "bg-interested-fg",
      interactive: false,
    },
    {
      key: "excluded",
      label: "Excluded leads",
      sublabel: "Not interested / DND",
      value: metrics.excludedLeads,
      valueClass: "text-ink-secondary",
      dotClass: "bg-ink-muted",
      interactive: true,
    },
  ];

  return (
    <section
      aria-label="Daily queue overview"
      className="overflow-hidden rounded-xl border border-border bg-surface shadow-card"
    >
      <div className="grid grid-cols-2 divide-y divide-border md:grid-cols-5 md:divide-x md:divide-y-0">
        {cells.map((cell, index) => {
          const isActive =
            cell.interactive && activeMetricFilter === cell.key;
          const baseClasses = cn(
            "flex flex-col items-start justify-between px-3 py-3 text-left transition-colors xl:px-4",
            index % 2 === 1 && "border-l border-border md:border-l-0",
            index === 4 && "col-span-2 md:col-span-1 border-l-0",
            isActive && "bg-accent-soft/70",
          );

          if (!cell.interactive) {
            return (
              <div key={cell.key} className={baseClasses}>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-secondary">
                  <span
                    aria-hidden="true"
                    className={cn("h-1.5 w-1.5 rounded-full", cell.dotClass)}
                  />
                  <span>{cell.label}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span
                    className={cn(
                      "text-2xl font-semibold tracking-tight leading-none",
                      TABULAR_NUMS_CLASS,
                      cell.valueClass,
                    )}
                  >
                    {cell.value}
                  </span>
                  <span className="truncate text-[11px] text-ink-muted md:hidden xl:inline">
                    {cell.sublabel}
                  </span>
                </div>
              </div>
            );
          }

          return (
            <button
              key={cell.key}
              type="button"
              onClick={() => onSelectFilter(cell.key as OverviewFilterKey)}
              aria-pressed={isActive}
              className={cn(
                baseClasses,
                "cursor-pointer hover:bg-surface-muted/70 focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
              )}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-secondary">
                  <span
                    aria-hidden="true"
                    className={cn("h-1.5 w-1.5 rounded-full", cell.dotClass)}
                  />
                  <span>{cell.label}</span>
                </span>
                {isActive ? (
                  <span className="rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                    Filtered
                  </span>
                ) : null}
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span
                  className={cn(
                    "text-2xl font-semibold tracking-tight leading-none",
                    TABULAR_NUMS_CLASS,
                    cell.valueClass,
                  )}
                >
                  {cell.value}
                </span>
                <span className="truncate text-[11px] text-ink-muted md:hidden xl:inline">
                  {cell.sublabel}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
