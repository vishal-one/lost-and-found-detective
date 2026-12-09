"use client";

import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { AlertOctagon, Clock, Copy, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { VoiceInputButton } from "@/components/VoiceInputButton";
import { formatZoneName } from "@/lib/formatters";
import type { PublicItem, VerificationSession } from "@/schemas/detective";

type AdminTab = "ESCALATIONS" | "AGING" | "WATCHLIST";

interface EnrichedEscalation extends VerificationSession {
  item_title?: string | null;
  item_category?: string | null;
  item_zone?: string | null;
}

const ADMIN_TABS: Array<{ id: AdminTab; label: string }> = [
  { id: "ESCALATIONS", label: "Escalations & Support Requests" },
  { id: "AGING", label: "Aging Lockers" },
  { id: "WATCHLIST", label: "Anti-Scam Watchlist" },
];

/**
 * TraceBack Security Admin Center (`/admin`).
 * Provides Gray-Zone Escalation review (Approve/Reject), 7-day Aging Lockers with live
 * "Simulate +7 Days" escalation & copyable WhatsApp Digest Card, and Anti-Scam Watchlist.
 */
export default function SecurityAdminPage() {
  const [activeTab, setActiveTab] = useState<AdminTab>("ESCALATIONS");
  const [escalations, setEscalations] = useState<EnrichedEscalation[]>([]);
  const [flaggedAccounts, setFlaggedAccounts] = useState<string[]>([]);
  const [agingItems, setAgingItems] = useState<PublicItem[]>([]);
  const [digestCard, setDigestCard] = useState<string>("");
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);

  const loadAdminState = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/escalations", { cache: "no-store" });
      if (!res.ok) {
        throw new Error("Could not load Security Admin queue.");
      }
      const data = await res.json();
      setEscalations((data.escalations ?? []) as EnrichedEscalation[]);
      setFlaggedAccounts((data.flagged_accounts ?? []) as string[]);
      setAgingItems((data.aging_items ?? []) as PublicItem[]);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to load admin escalations.",
      );
    }
  }, []);

  useEffect(() => {
    void loadAdminState();
  }, [loadAdminState]);

  async function handleResolution(action: "APPROVE" | "REJECT", targetId: string) {
    setBusy(true);
    setStatusMessage("");
    setErrorMessage("");
    try {
      const res = await fetch("/api/admin/escalations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          target_id: targetId,
          admin_note:
            adminNotes[targetId]?.trim() || `Reviewed in Security Admin Center (${action})`,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Admin action failed.");
      }
      setStatusMessage(
        action === "APPROVE"
          ? `Approved claim ${targetId} and issued Recovery OTP ${data.recovery_ticket?.otp_code ?? ""}.`
          : `Rejected claim ${targetId}.`,
      );
      await loadAdminState();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateSevenDays() {
    setBusy(true);
    setStatusMessage("");
    setErrorMessage("");
    try {
      const res = await fetch("/api/admin/escalations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SIMULATE_7_DAYS" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.escalation) {
        throw new Error(data.error || "Aging escalation simulation failed.");
      }
      setDigestCard(data.escalation.hostelDigestCard as string);
      setStatusMessage(
        `Simulated +7 days: escalated ${data.escalation.agedItemsCount} aging item(s) and found ${data.escalation.widenedMatchesCount} widened match(es) at 55% threshold.`,
      );
      await loadAdminState();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not run +7 days simulation.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyDigest() {
    if (!digestCard || typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(digestCard);
    setStatusMessage("Copied privacy-safe Hostel WhatsApp Digest Card to clipboard.");
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const idx = ADMIN_TABS.findIndex((t) => t.id === activeTab);
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveTab(ADMIN_TABS[(idx + 1) % ADMIN_TABS.length]!.id);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveTab(ADMIN_TABS[(idx - 1 + ADMIN_TABS.length) % ADMIN_TABS.length]!.id);
    }
  }

  const tabCounts: Record<AdminTab, number> = {
    ESCALATIONS: escalations.length,
    AGING: agingItems.length,
    WATCHLIST: flaggedAccounts.length,
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <section
          aria-labelledby="admin-heading"
          className="rounded-2xl bg-[#111114] border border-white/10 p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                Campus Security Oversight
              </p>
              <h1 id="admin-heading" className="text-2xl font-bold text-white mt-0.5">
                Security Admin Center
              </h1>
            </div>

            <div
              role="tablist"
              aria-label="Admin sections"
              onKeyDown={handleTabKeyDown}
              className="inline-flex flex-wrap gap-1.5 rounded-xl bg-[#09090B] p-1 border border-white/10"
            >
              {ADMIN_TABS.map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`tab-${tab.id.toLowerCase()}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`panel-${tab.id.toLowerCase()}`}
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                      selected
                        ? "bg-indigo-600 text-white"
                        : "text-zinc-300 hover:text-white hover:bg-white/5"
                    }`}
                  >
                    {tab.label} ({tabCounts[tab.id]})
                  </button>
                );
              })}
            </div>
          </div>

          <div aria-live="polite">
            {statusMessage ? (
              <p className="p-3 rounded-xl bg-[#09090B] border border-indigo-400/40 text-indigo-200 text-xs font-medium">
                {statusMessage}
              </p>
            ) : null}
          </div>

          {errorMessage ? (
            <p
              role="alert"
              className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs font-medium"
            >
              {errorMessage}
            </p>
          ) : null}
        </section>

        {activeTab === "ESCALATIONS" ? (
          <section
            id="panel-escalations"
            role="tabpanel"
            aria-labelledby="tab-escalations"
            className="space-y-4"
          >
            <h2 id="esc-tab-heading" className="text-lg font-bold text-white">
              Escalations &amp; Support Requests
            </h2>
            {escalations.length === 0 ? (
              <p className="text-sm text-zinc-400">No pending escalated claims.</p>
            ) : (
              <div className="space-y-4">
                {escalations.map((esc) => (
                  <article
                    key={esc.id}
                    className="rounded-2xl bg-[#111114] border border-white/10 hover:border-indigo-400/40 p-5 space-y-3 transition"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <p className="text-sm font-semibold text-white">
                          {esc.item_title ? `${esc.item_title}` : `Item ${esc.found_item_id}`}{" "}
                          <span className="font-mono text-xs text-zinc-400">
                            ({esc.id})
                          </span>
                        </p>
                        {esc.item_zone ? (
                          <span className="px-2 py-0.5 rounded-full bg-white/5 text-zinc-300 border border-white/10 text-[11px] font-medium">
                            {esc.item_zone}
                          </span>
                        ) : null}
                        {esc.escalation_source === "USER_REQUESTED" ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/30 text-[11px] font-semibold">
                            User Requested Help
                          </span>
                        ) : null}
                        {esc.ticket_code ? (
                          <span className="font-mono px-2 py-0.5 rounded-md bg-white/10 text-zinc-100 border border-white/15 text-[11px] font-semibold tabular-nums">
                            {esc.ticket_code}
                          </span>
                        ) : null}
                      </div>
                      <span className="shrink-0 font-mono px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-200 border border-indigo-400/30 text-xs font-semibold tabular-nums">
                        {esc.points_score ?? Math.round(esc.confidence_score * 100)}/100 Score
                      </span>
                    </div>

                    {esc.escalation_source === "USER_REQUESTED" ? (
                      <div className="rounded-xl bg-[#09090B] p-3.5 border border-amber-400/25 space-y-1.5 text-xs text-zinc-200">
                        {esc.user_contact_info ? (
                          <p>
                            <span className="text-zinc-400">Student Contact:</span>{" "}
                            <span className="font-mono text-white">{esc.user_contact_info}</span>
                          </p>
                        ) : null}
                        {esc.assigned_desk ? (
                          <p>
                            <span className="text-zinc-400">Assigned Desk:</span>{" "}
                            <span className="text-zinc-100 font-medium">{esc.assigned_desk}</span>
                          </p>
                        ) : null}
                        {esc.user_escalation_reason ? (
                          <p>
                            <span className="text-zinc-400">Explanation:</span>{" "}
                            {esc.user_escalation_reason}
                          </p>
                        ) : null}
                        {esc.in_person_proof_note ? (
                          <p>
                            <span className="text-zinc-400">In-Person Proof:</span>{" "}
                            {esc.in_person_proof_note}
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    <p className="text-sm text-zinc-200 bg-[#09090B] p-3.5 rounded-xl border border-white/10">
                      {esc.admin_comparison ?? "Side-by-side rubric comparison queued."}
                    </p>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label
                          htmlFor={`admin-note-${esc.id}`}
                          className="block text-xs font-medium text-zinc-300"
                        >
                          Optional Admin Reply / Desk Note
                        </label>
                        <VoiceInputButton
                          compact
                          disabled={busy}
                          label="Dictate admin note"
                          onTranscript={(text) =>
                            setAdminNotes((prev) => ({
                              ...prev,
                              [esc.id]: prev[esc.id] ? `${prev[esc.id]} ${text}` : text,
                            }))
                          }
                        />
                      </div>
                      <input
                        id={`admin-note-${esc.id}`}
                        type="text"
                        maxLength={500}
                        value={adminNotes[esc.id] ?? ""}
                        onChange={(e) =>
                          setAdminNotes((prev) => ({ ...prev, [esc.id]: e.target.value }))
                        }
                        placeholder="e.g., Bring student ID card to Security Desk between 2–5 PM"
                        className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-400"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolution("APPROVE", esc.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
                      >
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                        <span>Approve &amp; Issue OTP</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolution("REJECT", esc.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold transition"
                      >
                        <XCircle className="w-4 h-4" aria-hidden="true" />
                        <span>Reject Claim</span>
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {activeTab === "AGING" ? (
          <section
            id="panel-aging"
            role="tabpanel"
            aria-labelledby="tab-aging"
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2
                id="aging-tab-heading"
                className="text-lg font-bold text-white flex items-center gap-2"
              >
                <Clock className="w-5 h-5 text-indigo-400" aria-hidden="true" />
                Unclaimed Locker Items (&ge; 7 Days)
              </h2>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSimulateSevenDays()}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold transition"
              >
                Simulate +7 Days Escalation
              </button>
            </div>

            {agingItems.length === 0 ? (
              <p className="text-sm text-zinc-400">No items currently over 7 days old.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {agingItems.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-2xl bg-[#111114] border border-white/10 p-4 space-y-1.5 text-xs"
                  >
                    <h3 className="text-sm font-semibold text-white">
                      {item.public_summary.title}
                    </h3>
                    <p className="text-zinc-400">
                      {formatZoneName(item.zone_id)} · Logged{" "}
                      <span className="font-mono">
                        {new Date(item.created_at).toLocaleDateString()}
                      </span>
                    </p>
                    <p className="text-zinc-300">{item.public_summary.clean_description}</p>
                  </article>
                ))}
              </div>
            )}

            {digestCard ? (
              <div className="rounded-2xl bg-[#111114] border border-emerald-500/30 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                    Privacy-Safe Hostel WhatsApp Digest Card
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyDigest()}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-white text-xs font-medium border border-white/10"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy Digest</span>
                  </button>
                </div>
                <pre className="whitespace-pre-wrap text-xs font-mono text-zinc-200 bg-[#09090B] p-3.5 rounded-xl border border-white/10 overflow-x-auto">
                  {digestCard}
                </pre>
              </div>
            ) : null}
          </section>
        ) : null}

        {activeTab === "WATCHLIST" ? (
          <section
            id="panel-watchlist"
            role="tabpanel"
            aria-labelledby="tab-watchlist"
            className="space-y-4"
          >
            <h2
              id="watchlist-tab-heading"
              className="text-lg font-bold text-white flex items-center gap-2"
            >
              <AlertOctagon className="w-5 h-5 text-rose-400" aria-hidden="true" />
              Anti-Scam Watchlist (&ge; 3 Failed Electronics Claims)
            </h2>

            {flaggedAccounts.length === 0 ? (
              <p className="text-sm text-zinc-400">
                No accounts currently flagged by the anti-scam guard.
              </p>
            ) : (
              <ul className="space-y-2">
                {flaggedAccounts.map((uid) => (
                  <li
                    key={uid}
                    className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-3.5 text-sm text-rose-100 flex items-center gap-2"
                  >
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
                    <span>Flagged Claimant UID: {uid} (Mandatory Admin Review)</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </div>
    </AppShell>
  );
}
