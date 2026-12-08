"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import {
  CheckCircle2,
  Eye,
  LifeBuoy,
  LockKeyhole,
  Paperclip,
  Send,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { VoiceInputButton } from "@/components/VoiceInputButton";
import { compressImageToWebP } from "@/lib/client/imageCompression";
import { DEMO_USER_PROFILE } from "@/lib/firebase/client";
import { formatCategory, formatStatus, formatZoneName } from "@/lib/formatters";
import type {
  AgentTraceEvent,
  HandoffRecord,
  PublicItem,
  VerificationSession,
} from "@/schemas/detective";

/**
 * TraceBack Blind Verification Room (`/verify/[id]`).
 * Features `aria-live="polite"` questioning, JetBrains Mono confidence metering,
 * secondary proof upload escape hatch, and Safe Handoff Ticket + OTP confirmation.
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
  const [attemptsRemaining, setAttemptsRemaining] = useState<number>(3);
  const [showEscalateForm, setShowEscalateForm] = useState<boolean>(false);
  const [escalateContact, setEscalateContact] = useState<string>("");
  const [escalateReason, setEscalateReason] = useState<string>("");
  const [escalateProofNote, setEscalateProofNote] = useState<string>("");
  const [escalating, setEscalating] = useState<boolean>(false);
  const [escalateResult, setEscalateResult] = useState<{
    ticket_code: string;
    assigned_desk: string;
    message: string;
  } | null>(null);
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
        const loadedSession = sData.session as VerificationSession;
        setSession(loadedSession);
        setAttemptsRemaining(
          typeof sData.attempts_remaining === "number" ? sData.attempts_remaining : 3,
        );
        setLiveTraces((sData.agent_traces ?? []) as AgentTraceEvent[]);
        if (
          loadedSession?.status === "ESCALATED_ADMIN" &&
          loadedSession.escalation_source === "USER_REQUESTED" &&
          loadedSession.ticket_code
        ) {
          setEscalateResult({
            ticket_code: loadedSession.ticket_code,
            assigned_desk: loadedSession.assigned_desk ?? "Campus Security Desk",
            message: `Sent to Campus Management (${loadedSession.ticket_code}).`,
          });
        }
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

      const updatedSession = data.session as VerificationSession;
      setSession(updatedSession);
      if (typeof data.attempts_remaining === "number") {
        setAttemptsRemaining(data.attempts_remaining);
      } else if (updatedSession.status === "REJECTED") {
        setAttemptsRemaining(0);
      } else {
        setAttemptsRemaining((prev) => Math.max(0, prev - 1));
      }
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

  async function handleRequestManagementReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setErrorMsg("");
    setEscalating(true);
    try {
      const res = await fetch("/api/verify/escalate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          verification_id: session.id,
          found_item_id: session.found_item_id,
          reason: escalateReason.trim(),
          contact_info: escalateContact.trim(),
          in_person_proof_note: escalateProofNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not submit management escalation.");
      }

      setEscalateResult({
        ticket_code: data.ticket_code as string,
        assigned_desk: data.assigned_desk as string,
        message: data.message as string,
      });
      setSession((prev) =>
        prev
          ? {
              ...prev,
              status: "ESCALATED_ADMIN",
              escalation_source: "USER_REQUESTED",
              ticket_code: data.ticket_code as string,
              assigned_desk: data.assigned_desk as string,
              user_escalation_reason: escalateReason.trim(),
              user_contact_info: escalateContact.trim(),
              in_person_proof_note: escalateProofNote.trim() || null,
            }
          : prev,
      );
      setShowEscalateForm(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not send request to Campus Management.",
      );
    } finally {
      setEscalating(false);
    }
  }

  const confidencePct = session ? Math.round(session.confidence_score * 100) : 0;
  const maskedCount =
    item !== null ? item.pii_redacted_count + (item.secret_detail_bounding_boxes?.length ?? 0) : 0;
  const highlightManagementEscape = session?.status === "REJECTED" || attemptsRemaining === 0;

  return (
    <AppShell externalTraces={liveTraces}>
      <div className="max-w-4xl mx-auto space-y-6">
        <section
          aria-labelledby="verify-room-heading"
          className="rounded-2xl bg-[#111114] border border-white/10 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                <LockKeyhole className="w-3.5 h-3.5" aria-hidden="true" />
                Spoiler-Free Blind Verification
              </p>
              <h1 id="verify-room-heading" className="text-2xl font-bold text-white">
                {item ? item.public_summary.title : `Case ${itemId}`}
              </h1>
              {item ? (
                <p className="text-xs text-zinc-400">
                  {formatZoneName(item.zone_id)} · {formatCategory(item.public_summary.category)} ·{" "}
                  {item.public_summary.primary_color}
                </p>
              ) : null}
            </div>

            {session ? (
              <span
                className={`font-mono px-3 py-1 rounded-full text-xs font-semibold border tabular-nums ${
                  session.status === "VERIFIED"
                    ? "bg-emerald-500/15 text-emerald-200 border-emerald-500/30"
                    : session.status === "ESCALATED_ADMIN"
                      ? "bg-indigo-500/15 text-indigo-200 border-indigo-400/30"
                      : session.status === "REJECTED"
                        ? "bg-rose-500/15 text-rose-200 border-rose-500/30"
                        : "bg-white/5 text-zinc-200 border-white/10"
                }`}
              >
                {formatStatus(session.status)} · {confidencePct}%
              </span>
            ) : null}
          </div>

          {item?.image_data_url ? (
            <div className="relative rounded-xl overflow-hidden bg-[#09090B] border border-white/10 max-w-md">
              <img
                src={item.image_data_url}
                alt={`Clear product preview for ${item.public_summary.title} with masked clues`}
                width={448}
                height={240}
                className="w-full h-48 object-cover object-center"
              />
              <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-black/70 backdrop-blur-md border border-white/15 px-2.5 py-1 text-[11px] font-medium text-zinc-100">
                <Eye className="w-3 h-3 text-emerald-300" aria-hidden="true" />
                <span>
                  {maskedCount > 0
                    ? `Product Visible · ${maskedCount} ${maskedCount === 1 ? "Detail" : "Details"} Masked`
                    : "Product Visible · Clues Masked"}
                </span>
              </span>
            </div>
          ) : null}

          {/* Tabular Confidence Meter */}
          <div className="space-y-2">
            <div className="flex justify-between text-xs font-medium text-zinc-300">
              <span>Ownership Confidence Meter</span>
              <span className="font-mono tabular-nums text-white">{confidencePct}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Ownership confidence meter"
              aria-valuenow={confidencePct}
              aria-valuemin={0}
              aria-valuemax={100}
              className="w-full h-2.5 rounded-full bg-[#09090B] overflow-hidden border border-white/10"
            >
              <div
                style={{ width: `${confidencePct}%` }}
                className={`h-full transition-[width] duration-500 ${
                  confidencePct >= 80
                    ? "bg-emerald-500"
                    : confidencePct >= 55
                      ? "bg-indigo-400"
                      : "bg-indigo-600"
                }`}
              />
            </div>
          </div>

          {/* Live Transcript */}
          <div
            aria-live="polite"
            aria-label="Blind verification conversation transcript"
            className="space-y-3 max-h-80 overflow-y-auto rounded-xl bg-[#09090B] border border-white/10 p-4"
          >
            {!session ? (
              <p className="text-sm text-zinc-400">Initializing Blind Verification session...</p>
            ) : (
              session.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl p-3.5 text-sm ${
                    msg.role === "claimant"
                      ? "bg-indigo-600 text-white ml-8"
                      : msg.role === "system"
                        ? "bg-white/5 text-zinc-300 text-xs border border-white/10"
                        : "bg-[#111114] text-zinc-100 border border-white/10 mr-8"
                  }`}
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wider opacity-80 mb-1">
                    {msg.role === "detective"
                      ? "TraceBack Verifier"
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
              className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-sm font-medium flex items-center gap-2"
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
                  className="block text-sm font-medium text-zinc-100 mb-1"
                >
                  Open-Ended Ownership Answer
                </label>
                <p className="text-xs text-zinc-400 mb-1.5">
                  Type or tap the mic to speak your answer (scratches, stickers, straps, or ID
                  details).
                </p>
                <textarea
                  id="verify-answer"
                  rows={3}
                  required
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  placeholder="Describe subtle scratches, stickers, attached straps, contents, or ID details..."
                  className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500"
                />
              </div>

              <div className="rounded-xl bg-[#09090B] border border-white/10 p-4 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                  Upload Secondary Proof (0–15 pts)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="secondary-proof-note"
                      className="block text-xs font-medium text-zinc-300 mb-1"
                    >
                      Invoice / Serial / Lockscreen Note
                    </label>
                    <div className="flex items-start gap-2">
                      <input
                        id="secondary-proof-note"
                        type="text"
                        value={secondaryNote}
                        onChange={(e) => setSecondaryNote(e.target.value)}
                        placeholder="e.g., AppleCare receipt, lockscreen photo"
                        className="w-full rounded-lg border border-white/10 bg-[#111114] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
                      />
                      <VoiceInputButton
                        compact
                        label="Dictate secondary proof note"
                        onTranscript={(text) =>
                          setSecondaryNote((prev) => (prev ? `${prev} ${text}` : text))
                        }
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="secondary-proof-file"
                      className="block text-xs font-medium text-zinc-300 mb-1"
                    >
                      Optional Proof Image
                    </label>
                    <input
                      id="secondary-proof-file"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleSecondaryProofFile}
                      className="block w-full text-xs text-zinc-300 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-white/10 file:text-zinc-100 hover:file:bg-white/15"
                    />
                    {proofFileInfo ? (
                      <p className="mt-1 font-mono text-[11px] text-emerald-300">{proofFileInfo}</p>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-start gap-3">
                <button
                  type="submit"
                  disabled={submitting || answer.trim().length < 2}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? "Scoring Rubric..." : "Submit Blind Evidence"}</span>
                </button>
                <VoiceInputButton
                  label="Speak ownership verification answer"
                  onTranscript={(text) => setAnswer((prev) => (prev ? `${prev} ${text}` : text))}
                />
              </div>
            </form>
          ) : null}

          {session?.status === "ESCALATED_ADMIN" ? (
            <div className="rounded-xl bg-indigo-500/10 border border-indigo-400/30 p-4 space-y-2.5 text-sm text-indigo-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-white">
                  {session.escalation_source === "USER_REQUESTED"
                    ? "Sent to Campus Management"
                    : "Claim Escalated to Security Admin Queue"}
                </h2>
                {session.ticket_code || escalateResult?.ticket_code ? (
                  <span className="font-mono px-2.5 py-0.5 rounded-md bg-indigo-600 text-white text-xs font-bold tabular-nums">
                    {session.ticket_code ?? escalateResult?.ticket_code}
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-zinc-200">
                {escalateResult?.message ||
                  session.admin_comparison ||
                  "Claim queued for Campus Security Management verification."}
              </p>
              {session.assigned_desk || escalateResult?.assigned_desk ? (
                <p className="text-xs text-indigo-200">
                  Assigned Verification Desk:{" "}
                  <strong className="text-white">
                    {session.assigned_desk ?? escalateResult?.assigned_desk}
                  </strong>
                </p>
              ) : null}
              <Link
                href="/admin"
                className="inline-block px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
              >
                Open Security Admin Center
              </Link>
            </div>
          ) : null}

          {session && session.status !== "VERIFIED" && session.status !== "ESCALATED_ADMIN" ? (
            <div
              className={`rounded-xl border p-4 sm:p-5 space-y-3 transition ${
                highlightManagementEscape
                  ? "bg-amber-500/10 border-amber-400/40"
                  : "bg-[#09090B] border-white/10"
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                    <LifeBuoy
                      className={`w-4 h-4 ${
                        highlightManagementEscape ? "text-amber-300" : "text-indigo-300"
                      }`}
                      aria-hidden="true"
                    />
                    <span>Can&apos;t answer these questions? Talk to Campus Management</span>
                  </h2>
                  <p className="text-xs text-zinc-300">
                    {highlightManagementEscape
                      ? "Out of automated verification attempts. Request human review and bring ID or proof in person to the Security Desk."
                      : "Don't remember exact scratches or stickers? Escalate directly to Campus Security Management for in-person ID verification."}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowEscalateForm((prev) => !prev)}
                  className={`shrink-0 px-4 py-2 rounded-lg text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                    highlightManagementEscape
                      ? "bg-amber-500 hover:bg-amber-400 text-zinc-950"
                      : "bg-white/10 hover:bg-white/15 text-zinc-100 border border-white/15"
                  }`}
                >
                  {showEscalateForm ? "Hide Review Form" : "Request Management Review"}
                </button>
              </div>

              {showEscalateForm ? (
                <form
                  onSubmit={handleRequestManagementReview}
                  className="pt-3 border-t border-white/10 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="mgmt-contact"
                        className="block text-xs font-medium text-zinc-200 mb-1"
                      >
                        Phone, Campus Email, or Roll Number
                      </label>
                      <div className="flex items-start gap-2">
                        <input
                          id="mgmt-contact"
                          type="text"
                          required
                          minLength={3}
                          maxLength={120}
                          value={escalateContact}
                          onChange={(e) => setEscalateContact(e.target.value)}
                          placeholder="e.g., 2024CS042 · +91-98XXX-XXXXX"
                          className="w-full rounded-lg border border-white/10 bg-[#111114] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
                        />
                        <VoiceInputButton
                          compact
                          label="Dictate student contact info"
                          onTranscript={(text) =>
                            setEscalateContact((prev) => (prev ? `${prev} ${text}` : text))
                          }
                        />
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="mgmt-proof-note"
                        className="block text-xs font-medium text-zinc-200 mb-1"
                      >
                        Optional In-Person Proof Note
                      </label>
                      <div className="flex items-start gap-2">
                        <input
                          id="mgmt-proof-note"
                          type="text"
                          maxLength={500}
                          value={escalateProofNote}
                          onChange={(e) => setEscalateProofNote(e.target.value)}
                          placeholder="e.g., Can unlock device or show purchase invoice at desk"
                          className="w-full rounded-lg border border-white/10 bg-[#111114] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
                        />
                        <VoiceInputButton
                          compact
                          label="Dictate in-person proof note"
                          onTranscript={(text) =>
                            setEscalateProofNote((prev) => (prev ? `${prev} ${text}` : text))
                          }
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="mgmt-reason"
                        className="block text-xs font-medium text-zinc-200"
                      >
                        Why you believe this is yours
                      </label>
                      <VoiceInputButton
                        compact
                        label="Dictate ownership explanation"
                        onTranscript={(text) =>
                          setEscalateReason((prev) => (prev ? `${prev} ${text}` : text))
                        }
                      />
                    </div>
                    <textarea
                      id="mgmt-reason"
                      rows={2}
                      required
                      minLength={10}
                      maxLength={1000}
                      value={escalateReason}
                      onChange={(e) => setEscalateReason(e.target.value)}
                      placeholder="Explain when/where you lost it and why you can verify ownership in person..."
                      className="w-full rounded-lg border border-white/10 bg-[#111114] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={
                      escalating ||
                      escalateContact.trim().length < 3 ||
                      escalateReason.trim().length < 10
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    <LifeBuoy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {escalating ? "Sending to Campus Management..." : "Send to Campus Management"}
                    </span>
                  </button>
                </form>
              ) : null}
            </div>
          ) : null}

          {session?.status === "VERIFIED" && recoveryTicket ? (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5 text-sm text-zinc-100">
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                    Safe Handoff Ticket ({formatStatus(recoveryTicket.status)})
                  </h2>
                  <p className="text-xs text-zinc-300">
                    Mutual Safe Checkpoint:{" "}
                    <strong className="text-white">
                      {formatZoneName(recoveryTicket.handoff_zone_id)}
                    </strong>{" "}
                    · {recoveryTicket.scheduled_slot}
                  </p>
                  <p className="text-xs text-zinc-300">
                    4-Digit Pickup OTP:{" "}
                    <span className="font-mono font-bold text-white bg-indigo-600 px-2.5 py-0.5 rounded-md tabular-nums">
                      {recoveryTicket.otp_code}
                    </span>
                  </p>
                </div>

                {recoveryTicket.qr_data_url ? (
                  <img
                    src={recoveryTicket.qr_data_url}
                    alt={`Scannable recovery QR code for ticket ${recoveryTicket.id}`}
                    width={112}
                    height={112}
                    className="w-28 h-28 rounded-xl bg-white p-1.5 border border-white/20 shrink-0"
                  />
                ) : null}
              </div>

              {recoveryTicket.status === "SCHEDULED" ? (
                <button
                  type="button"
                  disabled={confirming}
                  onClick={() => void handleConfirmHandover()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {confirming ? "Verifying OTP..." : "Confirm Handover (Simulate Scan)"}
                  </span>
                </button>
              ) : (
                <p className="text-sm font-semibold text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {karmaMsg || "Item marked Recovered and Finder awarded +50 Campus Karma."}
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
