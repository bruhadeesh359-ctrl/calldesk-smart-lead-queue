"use client";

import { Ban, Clock, History, PhoneCall, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  TABULAR_NUMS_CLASS,
  formatInr,
  formatLeadSource,
} from "@/lib/domain/format";
import type {
  AiSuggestion,
  CallLog,
  CallOutcome,
  RankedLead,
} from "@/lib/domain/schemas";
import { formatUtcToIstDateTime } from "@/lib/domain/time";
import { cn } from "@/lib/utils";
import { InterestBadge, StatusBadge } from "@/components/workspace/badges";
import { AiAssistancePanel, type AiPreviewDraft } from "./AiAssistancePanel";
import { CallHistoryTimeline } from "./CallHistoryTimeline";
import { CallLogForm } from "./CallLogForm";
import { LeadControlBar } from "./LeadControlBar";

interface LeadDrawerProps {
  rankedLead: RankedLead | null;
  callLogs: CallLog[];
  aiSuggestions: AiSuggestion[];
  savedAiDraft: AiPreviewDraft | null;
  asOfUtc: Date;
  onClose: () => void;
  onToggleOptOut: (leadId: string, nextOptOut: boolean) => void;
  onSavePreviewCall: (
    leadId: string,
    input: {
      outcome: CallOutcome;
      notes: string;
      followUpAtUtc: string | null;
      reopenConfirmed: boolean;
    },
  ) => void;
  onSaveAiDraft: (leadId: string, draft: AiPreviewDraft) => void;
  onResetAiDraft: (leadId: string) => void;
}

export function LeadDrawer({
  rankedLead,
  callLogs,
  aiSuggestions,
  savedAiDraft,
  asOfUtc,
  onClose,
  onToggleOptOut,
  onSavePreviewCall,
  onSaveAiDraft,
  onResetAiDraft,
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
      const targetTop = target.offsetTop - 12;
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
    const threshold = container.scrollTop + 120;
    const atBottom =
      container.scrollTop + container.clientHeight >=
      container.scrollHeight - 8;
    let nextSection: "log" | "ai" | "history" = "log";
    if (atBottom || (historyEl && threshold >= historyEl.offsetTop)) {
      nextSection = "history";
    } else if (aiEl && threshold >= aiEl.offsetTop) {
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
  const latestSampleSuggestion =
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
                { id: "ai", label: "AI Preview", icon: Sparkles },
                {
                  id: "history",
                  label: `History (${callLogs.length})`,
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
            onToggleOptOut={(next) => onToggleOptOut(lead.id, next)}
          />

          <div data-drawer-section="log">
            <CallLogForm
              key={lead.id}
              lead={lead}
              asOfUtc={asOfUtc}
              onSavePreviewCall={(input) => onSavePreviewCall(lead.id, input)}
            />
          </div>

          <div data-drawer-section="ai">
            <AiAssistancePanel
              key={`${lead.id}-${latestCall?.id ?? "none"}`}
              leadName={lead.customerName}
              latestCall={latestCall}
              sampleSuggestion={latestSampleSuggestion}
              savedDraft={savedAiDraft}
              onSaveDraft={(draft) => onSaveAiDraft(lead.id, draft)}
              onResetDraft={() => onResetAiDraft(lead.id)}
            />
          </div>

          <div data-drawer-section="history">
            <CallHistoryTimeline
              callLogs={callLogs}
              aiSuggestions={aiSuggestions}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
