"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { CheckCircle2, LockKeyhole, Paperclip, Send, ShieldAlert, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { compressImageToWebP } from "@/lib/client/imageCompression";
import { DEMO_USER_PROFILE } from "@/lib/firebase/client";
import type {
  AgentTraceEvent,
  HandoffRecord,
  PublicItem,
  VerificationSession,
} from "@/schemas/detective";

/**
 * View 3: Detective Verification Room (`/verify/[id]`).
 * Provides spoiler-free `aria-live="polite"` blind questioning, animated Ownership Confidence Meter,
 * secondary proof upload escape hatch, and Safe Handoff Ticket with QR + OTP handover confirmation.
 */
export default function VerifyRoomPage() {
  const params = useParams<{ id: string }>();
  const itemId = params?.id ?? "";

  const [item, setItem] = useState<PublicItem | null>(null);
  const [session, setSession] = useState<VerificationSession | null>(null);
  const [recoveryTicket, setRecoveryTicket] = useState<HandoffRecord | null>(null);
  const [liveTraces, setLiveTraces] = useState<AgentTraceEvent[]>([]);

  const [answer, setAnswer] = useState<string>("");
  const [secondaryNote, setSecondaryNote] = useState<string>("");
  const [secondaryBase64, setSecondaryBase64] = useState<string | undefined>(undefined);
  const [proofFileInfo, setProofFileInfo] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [confirming, setConfirming] = useState<boolean>(false);
  const [karmaMsg, setKarmaMsg] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  const initSession = useCallback(async () => {
    if (!itemId) return;
    setErrorMsg("");
    try {
      const [itemRes, startRes] = await Promise.all([
        fetch(`/api/items/${encodeURIComponent(itemId)}`),
        fetch("/api/verify/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            found_item_id: itemId,
            claimant_uid: DEMO_USER_PROFILE.uid,
          }),
        }),
      ]);

      if (itemRes.ok) {
        const iData = await itemRes.json();
        setItem(iData.item as PublicItem);
      }
      if (startRes.ok) {
        const sData = await startRes.json();
        setSession(sData.session as VerificationSession);
        setLiveTraces((sData.agent_traces ?? []) as AgentTraceEvent[]);
      } else {
        const errData = await startRes.json();
        setErrorMsg(errData.error || "Unable to initiate verification.");
      }
    } catch {
      setErrorMsg("Could not connect to verification service.");
    }
  }, [itemId]);

  useEffect(() => {
    void initSession();
  }, [initSession]);

  async function handleSecondaryProofFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      setSecondaryBase64(undefined);
      setProofFileInfo("");
      return;
    }
    try {
      const compressed = await compressImageToWebP(file);
      setSecondaryBase64(compressed.base64);
      setProofFileInfo(`Attached proof (${Math.round(compressed.byteSize / 1024)} KB WebP)`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not attach proof image.");
    }
  }

  async function handleRespond(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setErrorMsg("");
    setSubmitting(true);

    try {
      const res = await fetch("/api/verify/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          found_item_id: session.found_item_id,
          verification_id: session.id,
          answer: answer.trim(),
          secondary_proof_note: secondaryNote.trim() || undefined,
          secondary_proof_base64: secondaryBase64,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Verification evaluation failed.");
      }

      setSession(data.session as VerificationSession);
      if (data.recovery_ticket) {
        setRecoveryTicket(data.recovery_ticket as HandoffRecord);
      }
      setLiveTraces((prev) => [...((data.traces ?? []) as AgentTraceEvent[]), ...prev]);
      setAnswer("");
      setSecondaryNote("");
      setSecondaryBase64(undefined);
      setProofFileInfo("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not submit verification response.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmHandover() {
    if (!recoveryTicket) return;
    setErrorMsg("");
    setConfirming(true);
    try {
      const res = await fetch("/api/recovery/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recovery_id: recoveryTicket.id,
          otp: recoveryTicket.otp_code,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Handover confirmation failed.");
      }
      setRecoveryTicket(data.handoff as HandoffRecord);
      setKarmaMsg(
        data.message || "Recovery confirmed via OTP and Finder awarded +50 Campus Karma.",
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Handover failed.");
    } finally {
      setConfirming(false);
    }
  }

  const confidencePct = session ? Math.round(session.confidence_score * 100) : 0;

  return (
    <AppShell externalTraces={liveTraces}>
      <div className="max-w-4xl mx-auto space-y-6">
        <section
          aria-labelledby="verify-room-heading"
          className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <LockKeyhole className="w-3.5 h-3.5" aria-hidden="true" />
                Spoiler-Free Blind Verification Room
              </p>
              <h2 id="verify-room-heading" className="text-xl font-extrabold text-white mt-0.5">
                {item ? item.public_summary.title : `Case ${itemId}`}
              </h2>
              {item ? (
                <p className="text-xs text-slate-300 mt-0.5">
                  Zone: {item.zone_id} • Category: {item.public_summary.category} • Color:{" "}
                  {item.public_summary.primary_color}
                </p>
              ) : null}
            </div>

            {session ? (
              <span
                className={`px-3 py-1 rounded-full text-xs font-extrabold border ${
                  session.status === "VERIFIED"
                    ? "bg-emerald-900 text-emerald-100 border-emerald-500"
                    : session.status === "ESCALATED_ADMIN"
                      ? "bg-amber-900 text-amber-100 border-amber-500"
                      : session.status === "REJECTED"
                        ? "bg-rose-900 text-rose-100 border-rose-500"
                        : "bg-slate-800 text-slate-100 border-slate-600"
                }`}
              >
                {session.status} ({confidencePct}%)
              </span>
            ) : null}
          </div>

          {/* Animated Ownership Confidence Meter */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs font-bold text-slate-200">
              <span>Ownership Confidence Meter</span>
              <span>{confidencePct}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Ownership confidence meter"
              aria-valuenow={confidencePct}
              aria-valuemin={0}
              aria-valuemax={100}
              className="w-full h-3 rounded-full bg-slate-800 overflow-hidden border border-slate-700"
            >
              <div
                style={{ width: `${confidencePct}%` }}
                className={`h-full transition-all duration-500 ${
                  confidencePct >= 80
                    ? "bg-emerald-500"
                    : confidencePct >= 55
                      ? "bg-amber-400"
                      : "bg-sky-500"
                }`}
              />
            </div>
          </div>

          {/* Live Transcript */}
          <div
            aria-live="polite"
            aria-label="Blind Detective verification transcript"
            className="space-y-3 max-h-80 overflow-y-auto rounded-xl bg-slate-950 border border-slate-800 p-4"
          >
            {!session ? (
              <p className="text-sm text-slate-300">Initializing Blind Detective session...</p>
            ) : (
              session.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-lg p-3 text-sm ${
                    msg.role === "claimant"
                      ? "bg-amber-400 text-slate-950 font-medium ml-8"
                      : msg.role === "system"
                        ? "bg-slate-800 text-slate-200 text-xs border border-slate-700"
                        : "bg-slate-900 text-slate-100 border border-slate-700 mr-8"
                  }`}
                >
                  <p className="text-[11px] font-extrabold uppercase tracking-wider opacity-80 mb-1">
                    {msg.role === "detective"
                      ? "Detective AI"
                      : msg.role === "claimant"
                        ? "Your Response"
                        : "Security Protocol"}
                  </p>
                  <p className="whitespace-pre-line">{msg.content}</p>
                </div>
              ))
            )}
          </div>

          {errorMsg ? (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-950 border border-rose-700 text-rose-100 text-sm font-semibold flex items-center gap-2"
            >
              <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          {session?.status === "IN_PROGRESS" ? (
            <form onSubmit={handleRespond} className="space-y-4">
              <div>
                <label
                  htmlFor="verify-answer"
                  className="block text-sm font-bold text-slate-100 mb-1"
                >
                  Open-Ended Ownership Answer
                </label>
                <textarea
                  id="verify-answer"
                  rows={3}
                  required
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  placeholder="Describe subtle scratches, stickers, attached straps, contents, or ID details..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400"
                />
              </div>

              <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                  Upload Secondary Proof (Escape Hatch • 0–15 pts)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="secondary-proof-note"
                      className="block text-xs font-semibold text-slate-200 mb-1"
                    >
                      Invoice / Serial / Lockscreen Note
                    </label>
                    <input
                      id="secondary-proof-note"
                      type="text"
                      value={secondaryNote}
                      onChange={(e) => setSecondaryNote(e.target.value)}
                      placeholder="e.g., AppleCare receipt, lockscreen photo of dog"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-400"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="secondary-proof-file"
                      className="block text-xs font-semibold text-slate-200 mb-1"
                    >
                      Optional Proof Image
                    </label>
                    <input
                      id="secondary-proof-file"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleSecondaryProofFile}
                      className="block w-full text-xs text-slate-200 file:mr-2 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-xs file:font-bold file:bg-slate-800 file:text-amber-300"
                    />
                    {proofFileInfo ? (
                      <p className="mt-1 text-[11px] text-emerald-300">{proofFileInfo}</p>
                    ) : null}
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || answer.trim().length < 2}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-sm font-extrabold"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>{submitting ? "Scoring Rubric..." : "Submit Blind Evidence"}</span>
              </button>
            </form>
          ) : null}

          {session?.status === "ESCALATED_ADMIN" ? (
            <div className="rounded-xl bg-amber-950/60 border border-amber-600 p-4 space-y-2 text-sm text-amber-100">
              <p className="font-bold">Claim Escalated to Security Admin Queue (Gray Zone)</p>
              <p className="text-xs">{session.admin_comparison}</p>
              <Link
                href="/admin"
                className="inline-block px-3.5 py-1.5 rounded-lg bg-amber-400 text-slate-950 text-xs font-extrabold"
              >
                Open Security Admin Center
              </Link>
            </div>
          ) : null}

          {session?.status === "VERIFIED" && recoveryTicket ? (
            <div className="rounded-xl bg-emerald-950/60 border border-emerald-600 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5 text-sm text-emerald-50">
                  <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-emerald-300" aria-hidden="true" />
                    Safe Handoff Ticket ({recoveryTicket.status})
                  </h3>
                  <p className="text-xs text-emerald-100">
                    Mutual Safe Checkpoint: <strong>{recoveryTicket.handoff_zone_id}</strong> •{" "}
                    {recoveryTicket.scheduled_slot}
                  </p>
                  <p className="text-xs">
                    4-Digit Pickup OTP:{" "}
                    <span className="font-mono font-extrabold text-slate-950 bg-amber-300 px-2 py-0.5 rounded">
                      {recoveryTicket.otp_code}
                    </span>
                  </p>
                </div>

                {recoveryTicket.qr_data_url ? (
                  <img
                    src={recoveryTicket.qr_data_url}
                    alt={`Scannable recovery QR code for ticket ${recoveryTicket.id}`}
                    className="w-28 h-28 rounded-lg bg-white p-1.5 border border-emerald-500 shrink-0"
                  />
                ) : null}
              </div>

              {recoveryTicket.status === "SCHEDULED" ? (
                <button
                  type="button"
                  disabled={confirming}
                  onClick={() => void handleConfirmHandover()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-extrabold"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {confirming ? "Verifying OTP..." : "Confirm Handover (Simulate Scan)"}
                  </span>
                </button>
              ) : (
                <p className="text-sm font-bold text-emerald-200 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {karmaMsg || "Item marked RECOVERED and Finder awarded +50 Campus Karma."}
                  </span>
                </p>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}
