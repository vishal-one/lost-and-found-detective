"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertOctagon, Clock, Copy, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import type { PublicItem, VerificationSession } from "@/schemas/detective";

type AdminTab = "ESCALATIONS" | "AGING" | "WATCHLIST";

/**
 * View 5: Security Admin Center (`/admin`).
 * Provides Gray-Zone Escalation review (Approve/Reject), 7-day Aging Lockers with live
 * "Simulate +7 Days" escalation & copyable WhatsApp Digest Card, and Anti-Scam Watchlist.
 */
export default function SecurityAdminPage() {
  const [activeTab, setActiveTab] = useState<AdminTab>("ESCALATIONS");
  const [escalations, setEscalations] = useState<VerificationSession[]>([]);
  const [flaggedAccounts, setFlaggedAccounts] = useState<string[]>([]);
  const [agingItems, setAgingItems] = useState<PublicItem[]>([]);
  const [digestCard, setDigestCard] = useState<string>("");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);

  const loadAdminState = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/escalations");
      if (res.ok) {
        const data = await res.json();
        setEscalations((data.escalations ?? []) as VerificationSession[]);
        setFlaggedAccounts((data.flagged_accounts ?? []) as string[]);
        setAgingItems((data.aging_items ?? []) as PublicItem[]);
      }
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    void loadAdminState();
  }, [loadAdminState]);

  async function handleResolution(action: "APPROVE" | "REJECT", targetId: string) {
    setBusy(true);
    setStatusMessage("");
    try {
      const res = await fetch("/api/admin/escalations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          target_id: targetId,
          admin_note: `Reviewed in Security Admin Center (${action})`,
        }),
      });
      const data = await res.json();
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
      setStatusMessage(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateSevenDays() {
    setBusy(true);
    setStatusMessage("");
    try {
      const res = await fetch("/api/admin/escalations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SIMULATE_7_DAYS" }),
      });
      const data = await res.json();
      if (res.ok && data.escalation) {
        setDigestCard(data.escalation.hostelDigestCard as string);
        setStatusMessage(
          `Simulated +7 days: escalated ${data.escalation.agedItemsCount} aging item(s) and found ${data.escalation.widenedMatchesCount} widened match(es) at 55% threshold.`,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyDigest() {
    if (!digestCard || typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(digestCard);
    setStatusMessage("Copied PII-safe Hostel WhatsApp Digest Card to clipboard.");
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <section
          aria-labelledby="admin-heading"
          className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Campus Security Oversight
              </p>
              <h2 id="admin-heading" className="text-2xl font-extrabold text-white">
                Security Admin Center
              </h2>
            </div>

            <div
              role="tablist"
              aria-label="Admin sections"
              className="inline-flex flex-wrap gap-1.5 rounded-xl bg-slate-950 p-1 border border-slate-700"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "ESCALATIONS"}
                onClick={() => setActiveTab("ESCALATIONS")}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold ${
                  activeTab === "ESCALATIONS"
                    ? "bg-amber-400 text-slate-950"
                    : "text-slate-200 hover:bg-slate-800"
                }`}
              >
                Gray-Zone Escalations ({escalations.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "AGING"}
                onClick={() => setActiveTab("AGING")}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold ${
                  activeTab === "AGING"
                    ? "bg-amber-400 text-slate-950"
                    : "text-slate-200 hover:bg-slate-800"
                }`}
              >
                Aging Lockers ({agingItems.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "WATCHLIST"}
                onClick={() => setActiveTab("WATCHLIST")}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold ${
                  activeTab === "WATCHLIST"
                    ? "bg-amber-400 text-slate-950"
                    : "text-slate-200 hover:bg-slate-800"
                }`}
              >
                Anti-Scam Watchlist ({flaggedAccounts.length})
              </button>
            </div>
          </div>

          <div aria-live="polite">
            {statusMessage ? (
              <p className="p-3 rounded-lg bg-slate-950 border border-amber-500 text-amber-200 text-xs font-semibold">
                {statusMessage}
              </p>
            ) : null}
          </div>
        </section>

        {activeTab === "ESCALATIONS" ? (
          <section aria-labelledby="esc-tab-heading" className="space-y-4">
            <h3 id="esc-tab-heading" className="text-lg font-bold text-white">
              Gray-Zone Claims (55–79% Confidence)
            </h3>
            {escalations.length === 0 ? (
              <p className="text-sm text-slate-300">No pending escalated claims.</p>
            ) : (
              <div className="space-y-4">
                {escalations.map((esc) => (
                  <article
                    key={esc.id}
                    className="rounded-xl bg-slate-900 border border-amber-500/70 p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-extrabold text-white">
                        Session {esc.id} • Item {esc.found_item_id} • Claimant {esc.claimant_uid}
                      </p>
                      <span className="px-2.5 py-1 rounded-full bg-amber-900 text-amber-100 border border-amber-500 text-xs font-bold">
                        {esc.points_score ?? Math.round(esc.confidence_score * 100)}/100 Score
                      </span>
                    </div>

                    <p className="text-sm text-slate-200 bg-slate-950 p-3 rounded-lg border border-slate-800">
                      {esc.admin_comparison ?? "Side-by-side rubric comparison queued."}
                    </p>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolution("APPROVE", esc.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-extrabold"
                      >
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                        <span>Approve &amp; Issue OTP</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolution("REJECT", esc.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-800 hover:bg-rose-700 text-white text-xs font-extrabold"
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
          <section aria-labelledby="aging-tab-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3
                id="aging-tab-heading"
                className="text-lg font-bold text-white flex items-center gap-2"
              >
                <Clock className="w-5 h-5 text-amber-300" aria-hidden="true" />
                Unclaimed Locker Items (&ge; 7 Days)
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSimulateSevenDays()}
                className="px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold"
              >
                Simulate +7 Days Escalation
              </button>
            </div>

            {agingItems.length === 0 ? (
              <p className="text-sm text-slate-300">No items currently over 7 days old.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {agingItems.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-xl bg-slate-900 border border-slate-700 p-4 space-y-1.5 text-xs"
                  >
                    <p className="text-sm font-bold text-white">{item.public_summary.title}</p>
                    <p className="text-slate-300">
                      Zone: {item.zone_id} • Logged:{" "}
                      {new Date(item.created_at).toLocaleDateString()}
                    </p>
                    <p className="text-slate-200">{item.public_summary.clean_description}</p>
                  </article>
                ))}
              </div>
            )}

            {digestCard ? (
              <div className="rounded-xl bg-slate-900 border border-emerald-600 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                    PII-Safe Hostel WhatsApp Digest Card
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyDigest()}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold border border-slate-600"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy Digest</span>
                  </button>
                </div>
                <pre className="whitespace-pre-wrap text-xs font-mono text-slate-100 bg-slate-950 p-3 rounded-lg border border-slate-800">
                  {digestCard}
                </pre>
              </div>
            ) : null}
          </section>
        ) : null}

        {activeTab === "WATCHLIST" ? (
          <section aria-labelledby="watchlist-tab-heading" className="space-y-4">
            <h3
              id="watchlist-tab-heading"
              className="text-lg font-bold text-white flex items-center gap-2"
            >
              <AlertOctagon className="w-5 h-5 text-rose-400" aria-hidden="true" />
              Anti-Scam Watchlist (&ge; 3 Failed Electronics Claims)
            </h3>

            {flaggedAccounts.length === 0 ? (
              <p className="text-sm text-slate-300">
                No accounts currently flagged by the anti-scam guard.
              </p>
            ) : (
              <ul className="space-y-2">
                {flaggedAccounts.map((uid) => (
                  <li
                    key={uid}
                    className="rounded-lg bg-rose-950/60 border border-rose-700 p-3 text-sm text-rose-100 flex items-center gap-2"
                  >
                    <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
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
