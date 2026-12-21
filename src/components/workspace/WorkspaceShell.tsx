"use client";

import { Info, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  formatLeadSource,
  getActiveDisplayInterest,
} from "@/lib/domain/format";
import { matchesMaskedPhoneQuery } from "@/lib/domain/phone";
import { rankLeads } from "@/lib/domain/ranking";
import type {
  CallLog,
  CallOutcome,
  LeadRecord,
  RankedLead,
} from "@/lib/domain/schemas";
import {
  createStaticPreviewFixture,
  type StaticPreviewFixture,
} from "@/lib/domain/static-preview-leads";
import { isSameIstDay } from "@/lib/domain/time";
import {
  applyCallOutcomeTransition,
  applyOptOutTransition,
} from "@/lib/domain/transitions";
import type { AiPreviewDraft } from "@/components/drawer/AiAssistancePanel";
import { LeadDrawer } from "@/components/drawer/LeadDrawer";
import {
  DailyOverviewStrip,
  type DailyOverviewMetrics,
  type OverviewFilterKey,
} from "./DailyOverviewStrip";
import { LeadTable } from "./LeadTable";
import {
  LeadTableToolbar,
  type LeadFilterState,
} from "./LeadTableToolbar";
import { NextCallQueue } from "./NextCallQueue";
import { WorkspaceHeader } from "./WorkspaceHeader";

const DEFAULT_FILTERS: LeadFilterState = {
  search: "",
  bucket: "all",
  status: "all",
  source: "all",
  interest: "all",
};

function makeLocalUuid(prefix: number, seq: number): string {
  return `${prefix}0000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

interface WorkspaceShellProps {
  initialAsOfUtc: string;
}

export function WorkspaceShell({ initialAsOfUtc }: WorkspaceShellProps) {
  // Build the entire fixture once from the single server-provided timestamp
  // so SSR and client hydration stay 100% consistent with zero Date.now() drift.
  const [snapshot, setSnapshot] = useState<StaticPreviewFixture>(() =>
    createStaticPreviewFixture(new Date(initialAsOfUtc)),
  );
  const [leads, setLeads] = useState<LeadRecord[]>(() => snapshot.leads);
  const [callLogs, setCallLogs] = useState<CallLog[]>(() => snapshot.callLogs);
  const [aiDrafts, setAiDrafts] = useState<Record<string, AiPreviewDraft>>({});
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [filters, setFilters] = useState<LeadFilterState>(DEFAULT_FILTERS);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const nextCallSeqRef = useRef(100);

  // Reuse Phase 1 deterministic ranking engine directly with the single snapshot clock.
  const queue = useMemo(
    () => rankLeads(leads, snapshot.asOfDate),
    [leads, snapshot.asOfDate],
  );

  const allRanked = useMemo<RankedLead[]>(
    () => [...queue.actionable, ...queue.upcoming, ...queue.excluded],
    [queue],
  );

  const rankedById = useMemo(() => {
    const map = new Map<string, RankedLead>();
    for (const item of allRanked) {
      map.set(item.lead.id, item);
    }
    return map;
  }, [allRanked]);

  const metrics = useMemo<DailyOverviewMetrics>(() => {
    const overdueCallbacks = queue.actionable.filter(
      (item) => item.tier === "overdue_callback",
    ).length;
    const dueLaterToday = queue.upcoming.filter(
      (item) =>
        item.lead.nextFollowUpAt !== null &&
        isSameIstDay(item.lead.nextFollowUpAt, snapshot.asOfUtc),
    ).length;
    const callsLoggedToday = callLogs.filter((call) =>
      isSameIstDay(call.occurredAt, snapshot.asOfUtc),
    ).length;

    return {
      overdueCallbacks,
      dueLaterToday,
      actionableLeads: queue.actionable.length,
      callsLoggedToday,
      excludedLeads: queue.excluded.length,
    };
  }, [queue, callLogs, snapshot.asOfUtc]);

  const filteredItems = useMemo(() => {
    const query = filters.search.trim().toLowerCase();

    return allRanked.filter((item) => {
      const { lead } = item;

      if (filters.bucket === "actionable" && item.bucket !== "actionable") {
        return false;
      }
      if (
        filters.bucket === "overdue" &&
        item.tier !== "overdue_callback"
      ) {
        return false;
      }
      if (filters.bucket === "upcoming" && item.bucket !== "upcoming") {
        return false;
      }
      if (
        filters.bucket === "due_today" &&
        !(
          item.bucket === "upcoming" &&
          lead.nextFollowUpAt !== null &&
          isSameIstDay(lead.nextFollowUpAt, snapshot.asOfUtc)
        )
      ) {
        return false;
      }
      if (filters.bucket === "excluded" && item.bucket !== "excluded") {
        return false;
      }

      if (filters.status !== "all" && lead.status !== filters.status) {
        return false;
      }
      if (filters.source !== "all" && lead.source !== filters.source) {
        return false;
      }

      if (filters.interest !== "all") {
        const activeInterest = lead.isOptedOut
          ? null
          : getActiveDisplayInterest(lead.status, lead.interestLevel);
        if (filters.interest === "none" && activeInterest !== null) {
          return false;
        }
        if (filters.interest !== "none" && activeInterest !== filters.interest) {
          return false;
        }
      }

      if (query.length > 0) {
        const nameMatch = lead.customerName.toLowerCase().includes(query);
        const sourceMatch = formatLeadSource(lead.source)
          .toLowerCase()
          .includes(query);
        const phoneMatch = matchesMaskedPhoneQuery(lead.phoneMasked, query);
        if (!nameMatch && !sourceMatch && !phoneMatch) {
          return false;
        }
      }

      return true;
    });
  }, [allRanked, filters, snapshot.asOfUtc]);

  const hasActiveFilters =
    filters.search.trim().length > 0 ||
    filters.bucket !== "all" ||
    filters.status !== "all" ||
    filters.source !== "all" ||
    filters.interest !== "all";

  const activeMetricFilter: OverviewFilterKey | null =
    filters.bucket === "overdue"
      ? "overdue"
      : filters.bucket === "due_today"
        ? "due_today"
        : filters.bucket === "actionable"
          ? "actionable"
          : filters.bucket === "excluded"
            ? "excluded"
            : null;

  const selectedRankedLead = selectedLeadId
    ? (rankedById.get(selectedLeadId) ?? null)
    : null;

  const selectedLeadCalls = useMemo(
    () =>
      selectedLeadId
        ? callLogs.filter((call) => call.leadId === selectedLeadId)
        : [],
    [callLogs, selectedLeadId],
  );

  const selectedLeadAiSuggestions = useMemo(
    () =>
      selectedLeadId
        ? snapshot.aiSuggestions.filter((s) => s.leadId === selectedLeadId)
        : [],
    [selectedLeadId, snapshot.aiSuggestions],
  );

  const handleCloseDrawer = useCallback(() => {
    setSelectedLeadId(null);
  }, []);

  function handleSelectMetricFilter(key: OverviewFilterKey) {
    setFilters((prev) => ({
      ...prev,
      bucket: prev.bucket === key ? "all" : key,
    }));
  }

  function handleFilterChange(patch: Partial<LeadFilterState>) {
    setFilters((prev) => ({ ...prev, ...patch }));
  }

  function handleResetFilters() {
    setFilters(DEFAULT_FILTERS);
  }

  function handleRefresh() {
    setIsRefreshing(true);
    const fresh = createStaticPreviewFixture(new Date());
    setSnapshot(fresh);
    setLeads(fresh.leads);
    setCallLogs(fresh.callLogs);
    setAiDrafts({});
    setSelectedLeadId(null);
    setNotice(
      "Preview snapshot refreshed with current IST time from static fixture (no network or database call).",
    );
    window.setTimeout(() => setIsRefreshing(false), 350);
  }

  function handleSignOutClick() {
    setNotice(
      "Sign-out is a visual preview control. PIN login and server-side sessions will be implemented in Phase 3.",
    );
  }

  function handleToggleOptOut(leadId: string, nextOptOut: boolean) {
    const target = leads.find((l) => l.id === leadId);
    if (!target) return;
    const result = applyOptOutTransition(
      target,
      nextOptOut,
      nextOptOut ? "Marked opted out in preview" : null,
      snapshot.asOfDate,
    );
    if (!result.ok) return;
    setLeads((prev) =>
      prev.map((lead) => (lead.id === leadId ? result.value : lead)),
    );
  }

  function handleSavePreviewCall(
    leadId: string,
    input: {
      outcome: CallOutcome;
      notes: string;
      followUpAtUtc: string | null;
      reopenConfirmed: boolean;
    },
  ) {
    const target = leads.find((l) => l.id === leadId);
    if (!target) return;
    const result = applyCallOutcomeTransition(
      target,
      {
        outcome: input.outcome,
        notes: input.notes,
        followUpAtUtc: input.followUpAtUtc,
        reopenConfirmed: input.reopenConfirmed,
      },
      snapshot.asOfDate,
    );
    if (!result.ok) return;

    const seq = nextCallSeqRef.current;
    nextCallSeqRef.current += 1;

    const newCall: CallLog = {
      id: makeLocalUuid(2, seq),
      leadId,
      clientRequestId: makeLocalUuid(3, seq),
      outcome: result.value.callLogDraft.outcome,
      notes: result.value.callLogDraft.notes,
      requestedFollowUpAt: result.value.callLogDraft.requestedFollowUpAt,
      occurredAt: result.value.callLogDraft.occurredAt,
      createdAt: result.value.callLogDraft.occurredAt,
    };

    setLeads((prev) =>
      prev.map((lead) => (lead.id === leadId ? result.value.lead : lead)),
    );
    setCallLogs((prev) => [newCall, ...prev]);
  }

  function handleSaveAiDraft(leadId: string, draft: AiPreviewDraft) {
    setAiDrafts((prev) => ({ ...prev, [leadId]: draft }));
  }

  function handleResetAiDraft(leadId: string) {
    setAiDrafts((prev) => {
      const next = { ...prev };
      delete next[leadId];
      return next;
    });
  }

  return (
    <div className="min-h-screen bg-canvas">
      <WorkspaceHeader
        asOfUtc={snapshot.asOfUtc}
        isRefreshing={isRefreshing}
        onRefresh={handleRefresh}
        onSignOutClick={handleSignOutClick}
      />

      <main className="mx-auto max-w-[1440px] space-y-4 px-4 py-4 sm:px-5 min-[1360px]:px-6 sm:py-5">
        {notice ? (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-lg border border-accent-border bg-accent-soft px-3.5 py-2 text-xs text-accent"
          >
            <span className="flex items-center gap-2">
              <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {notice}
            </span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss message"
              className="rounded p-0.5 hover:bg-accent/10"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        <DailyOverviewStrip
          metrics={metrics}
          activeMetricFilter={activeMetricFilter}
          onSelectFilter={handleSelectMetricFilter}
        />

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[304px_minmax(0,1fr)] min-[1360px]:grid-cols-[356px_minmax(0,1fr)] min-[1360px]:gap-5">
          <NextCallQueue
            actionable={queue.actionable}
            upcoming={queue.upcoming}
            asOfUtc={snapshot.asOfUtc}
            selectedLeadId={selectedLeadId}
            onSelectLead={setSelectedLeadId}
          />

          <section
            aria-label="Today's leads table"
            className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-card"
          >
            <LeadTableToolbar
              filters={filters}
              counts={{
                all: allRanked.length,
                actionable: queue.actionable.length,
                upcoming: queue.upcoming.length,
                excluded: queue.excluded.length,
              }}
              visibleCount={filteredItems.length}
              totalCount={allRanked.length}
              hasActiveFilters={hasActiveFilters}
              onChange={handleFilterChange}
              onReset={handleResetFilters}
            />

            <LeadTable
              items={filteredItems}
              asOfUtc={snapshot.asOfUtc}
              selectedLeadId={selectedLeadId}
              onSelectLead={setSelectedLeadId}
              onResetFilters={handleResetFilters}
            />
          </section>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 pt-1 pb-2 text-[11px] text-ink-muted">
          <span>
            Synthetic preview dataset ({allRanked.length} fictional leads · no
            real phone numbers or customer records).
          </span>
          <span>
            Changes stay in browser memory only — reset on page reload.
          </span>
        </footer>
      </main>

      <LeadDrawer
        rankedLead={selectedRankedLead}
        callLogs={selectedLeadCalls}
        aiSuggestions={selectedLeadAiSuggestions}
        savedAiDraft={
          selectedLeadId ? (aiDrafts[selectedLeadId] ?? null) : null
        }
        asOfUtc={snapshot.asOfDate}
        onClose={handleCloseDrawer}
        onToggleOptOut={handleToggleOptOut}
        onSavePreviewCall={handleSavePreviewCall}
        onSaveAiDraft={handleSaveAiDraft}
        onResetAiDraft={handleResetAiDraft}
      />
    </div>
  );
}
