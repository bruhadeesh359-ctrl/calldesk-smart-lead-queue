"use client";

import {
  AlertCircle,
  Ban,
  Clock,
  History,
  Loader2,
  PhoneCall,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SaveAiReviewResponseDto } from "@/lib/ai/schemas";
import type { LogCallResponseDto } from "@/lib/db/dto";
import {
  TABULAR_NUMS_CLASS,
  formatInr,
  formatLeadSource,
} from "@/lib/domain/format";
import type {
  AiSuggestion,
  CallLog,
  RankedLead,
} from "@/lib/domain/schemas";
import { formatUtcToIstDateTime } from "@/lib/domain/time";
import { cn } from "@/lib/utils";
import { InterestBadge, StatusBadge } from "@/components/workspace/badges";
import { AiAssistancePanel } from "./AiAssistancePanel";
import { CallHistoryTimeline } from "./CallHistoryTimeline";
import { CallLogForm } from "./CallLogForm";
import { LeadControlBar } from "./LeadControlBar";

interface LeadDrawerProps {
  rankedLead: RankedLead | null;
  callLogs: CallLog[];
  aiSuggestions: AiSuggestion[];
  isLoadingDetail: boolean;
  detailError: string | null;
  isUpdatingOptOut: boolean;
  optOutError: string | null;
  asOfUtc: Date;
  onClose: () => void;
  onRetryDetail: () => void;
  onToggleOptOut: (leadId: string, nextOptOut: boolean) => void;
  onCallSaved: (leadId: string, saved: LogCallResponseDto) => void;
  onAiSuggestionSaved: (leadId: string, saved: SaveAiReviewResponseDto) => void;
  onUnauthorized: () => void;
}

export function LeadDrawer({
  rankedLead,
  callLogs,
  aiSuggestions,
  isLoadingDetail,
  detailError,
  isUpdatingOptOut,
  optOutError,
  asOfUtc,
  onClose,
  onRetryDetail,
  onToggleOptOut,
  onCallSaved,
  onAiSuggestionSaved,
  onUnauthorized,
}: LeadDrawerProps) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [sectionState, setSectionState] = useState<{
    leadId: string | null;
    section: "log" | "ai" | "history";
  }>({ leadId: null, section: "log" });

  const selectedLeadId = rankedLead?.lead.id ?? null;
  const activeSection =
    sectionState.leadId === selectedLeadId ? sectionState.section : "log";

  useEffect(() => {
    if (!selectedLeadId) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [selectedLeadId, onClose]);

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [selectedLeadId]);

  function scrollToSection(section: "log" | "ai" | "history") {
    setSectionState({ leadId: selectedLeadId, section });
    const container = scrollContainerRef.current;
    const target = container?.querySelector<HTMLElement>(
      `[data-drawer-section="${section}"]`,
    );
    if (container && target) {
      const targetTop =
        target.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop -
        12;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    }
  }

  function handleDrawerScroll() {
    const container = scrollContainerRef.current;
    if (!container) return;
    const aiEl = container.querySelector<HTMLElement>('[data-drawer-section="ai"]');
    const historyEl = container.querySelector<HTMLElement>(
      '[data-drawer-section="history"]',
    );
    const containerTop = container.getBoundingClientRect().top;
    const aiOffset = aiEl ? aiEl.getBoundingClientRect().top - containerTop : Infinity;
    const historyOffset = historyEl
      ? historyEl.getBoundingClientRect().top - containerTop
      : Infinity;
    let nextSection: "log" | "ai" | "history" = "log";
    if (historyOffset <= 56) {
      nextSection = "history";
    } else if (aiOffset <= 56) {
      nextSection = "ai";
    }
    setSectionState((prev) =>
      prev.leadId === selectedLeadId && prev.section === nextSection
        ? prev
        : { leadId: selectedLeadId, section: nextSection },
    );
  }

  if (!rankedLead) {
    return null;
  }

  const { lead } = rankedLead;
  const sortedCalls = [...callLogs].sort(
    (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
  );
  const latestCall = sortedCalls[0] ?? null;
  const latestSuggestion =
    aiSuggestions.find((s) => s.status === "succeeded") ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lead-drawer-title"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close lead details drawer"
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-navy/25 backdrop-blur-[1px] transition-opacity"
      />

      {/* Drawer Panel */}
      <div className="relative z-10 flex h-full w-full max-w-[540px] flex-col border-l border-border bg-canvas shadow-drawer">
        {/* Sticky Header */}
        <div className="shrink-0 border-b border-border bg-surface px-5 pt-3.5 pb-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2
                id="lead-drawer-title"
                className="truncate text-base font-semibold tracking-tight text-navy"
              >
                {lead.customerName}
              </h2>
              <p
                className={cn(
                  "mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-secondary",
                  TABULAR_NUMS_CLASS,
                )}
              >
                <span>{lead.phoneMasked}</span>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-navy">
                  {formatInr(lead.requestedAmountInr)}
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatLeadSource(lead.source)}</span>
              </p>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Close lead details"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border text-ink-secondary transition-colors hover:bg-surface-muted hover:text-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <StatusBadge status={lead.status} />
            {!lead.isOptedOut ? (
              <InterestBadge
                status={lead.status}
                interestLevel={lead.interestLevel}
              />
            ) : null}
            {lead.nextFollowUpAt ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink-secondary",
                  TABULAR_NUMS_CLASS,
                )}
              >
                <Clock className="h-3 w-3" aria-hidden="true" />
                {formatUtcToIstDateTime(lead.nextFollowUpAt)}
              </span>
            ) : null}
          </div>

          {/* Factual queue / exclusion banner */}
          <div
            className={cn(
              "mt-2 flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] leading-4",
              rankedLead.bucket === "excluded"
                ? "border-overdue-border bg-overdue-bg/60 text-overdue-fg"
                : rankedLead.callbackTiming === "overdue"
                  ? "border-overdue-border bg-overdue-bg/60 text-overdue-fg"
                  : rankedLead.bucket === "upcoming"
                    ? "border-accent-border bg-accent-soft text-accent"
                    : "border-border bg-surface-muted/70 text-ink-secondary",
            )}
          >
            {rankedLead.bucket === "excluded" ? (
              <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              <strong className="font-semibold">
                {rankedLead.bucket === "excluded"
                  ? "Excluded from queue:"
                  : rankedLead.rankPosition !== null
                    ? `Queue #${rankedLead.rankPosition}:`
                    : "Scheduled later:"}
              </strong>{" "}
              {rankedLead.primaryReason}
            </span>
          </div>

          {/* Discoverable section jump links */}
          <nav
            aria-label="Jump to drawer section"
            className="mt-2.5 flex items-center gap-1.5 border-t border-border pt-2"
          >
            {(
              [
                { id: "log", label: "Log Call", icon: PhoneCall },
                { id: "ai", label: "AI Review", icon: Sparkles },
                {
                  id: "history",
                  label: isLoadingDetail
                    ? "History (...)"
                    : `History (${callLogs.length})`,
                  icon: History,
                },
              ] as const
            ).map((navItem) => {
              const Icon = navItem.icon;
              const isActive = activeSection === navItem.id;
              return (
                <button
                  key={navItem.id}
                  type="button"
                  onClick={() => scrollToSection(navItem.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
                    TABULAR_NUMS_CLASS,
                    isActive
                      ? "bg-accent-soft text-accent ring-1 ring-accent-border"
                      : "text-ink-secondary hover:bg-surface-muted hover:text-navy",
                  )}
                >
                  <Icon className="h-3 w-3" aria-hidden="true" />
                  <span>{navItem.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Scrollable Content */}
        <div
          ref={scrollContainerRef}
          onScroll={handleDrawerScroll}
          className="relative flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-5 pt-3.5 pb-8"
        >
          <LeadControlBar
            lead={lead}
            isUpdating={isUpdatingOptOut}
            error={optOutError}
            onToggleOptOut={(next) => onToggleOptOut(lead.id, next)}
          />

          <div data-drawer-section="log">
            <CallLogForm
              key={lead.id}
              lead={lead}
              asOfUtc={asOfUtc}
              onCallSaved={(saved) => onCallSaved(lead.id, saved)}
              onUnauthorized={onUnauthorized}
            />
          </div>

          <div data-drawer-section="ai">
            <AiAssistancePanel
              key={lead.id}
              leadId={lead.id}
              latestCall={latestCall}
              latestSuggestion={latestSuggestion}
              onSuggestionSaved={(saved) => onAiSuggestionSaved(lead.id, saved)}
              onUnauthorized={onUnauthorized}
            />
          </div>

          <div data-drawer-section="history">
            {isLoadingDetail && callLogs.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 py-8 text-xs text-ink-secondary">
                <Loader2
                  className="h-4 w-4 animate-spin text-accent"
                  aria-hidden="true"
                />
                <span>Loading persisted call history...</span>
              </div>
            ) : detailError ? (
              <div
                role="alert"
                className="flex flex-col items-center gap-2.5 rounded-lg border border-overdue-border bg-overdue-bg px-4 py-6 text-center text-xs text-overdue-fg"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{detailError}</span>
                </div>
                <button
                  type="button"
                  onClick={onRetryDetail}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-overdue-border bg-surface px-3 text-xs font-medium text-overdue-fg hover:bg-overdue-bg/60"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Retry History</span>
                </button>
              </div>
            ) : (
              <CallHistoryTimeline
                callLogs={callLogs}
                aiSuggestions={aiSuggestions}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
