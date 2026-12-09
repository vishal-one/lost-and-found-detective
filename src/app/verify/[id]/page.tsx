"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  CheckCircle2,
  Eye,
  LifeBuoy,
  LockKeyhole,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { AppShell, useActiveUser } from "@/components/AppShell";
import { VoiceInputButton } from "@/components/VoiceInputButton";
import { compressImageToWebP } from "@/lib/client/imageCompression";
import { formatCategory, formatStatus, formatZoneName } from "@/lib/formatters";
import type {
  AgentTraceEvent,
  HandoffRecord,
  PublicItem,
  VerificationSession,
} from "@/schemas/detective";

function VerifyRoomContent({
  onTraces,
}: {
  onTraces: (traces: AgentTraceEvent[], replace?: boolean) => void;
}) {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const { user } = useActiveUser();

  const itemId = params?.id ?? "";
  const lostItemId = searchParams?.get("lost_item_id") ?? undefined;

  const [item, setItem] = useState<PublicItem | null>(null);
  const [session, setSession] = useState<VerificationSession | null>(null);
  const [recoveryTicket, setRecoveryTicket] = useState<HandoffRecord | null>(null);
  const [otpInput, setOtpInput] = useState<string>("");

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

  const startFreshSession = useCallback(async () => {
    if (!itemId) return;
    setErrorMsg("");
    try {
      const startRes = await fetch("/api/verify/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          found_item_id: itemId,
          lost_item_id: lostItemId,
          claimant_uid: user.uid,
        }),
      });
      const sData = await startRes.json().catch(() => ({}));
      if (!startRes.ok) {
        setErrorMsg(sData.error || "Unable to initiate verification.");
        return;
      }
      setSession(sData.session as VerificationSession);
      setRecoveryTicket(null);
      setAttemptsRemaining(
        typeof sData.attempts_remaining === "number" ? sData.attempts_remaining : 3,
      );
      onTraces((sData.agent_traces ?? []) as AgentTraceEvent[], true);
    } catch {
      setErrorMsg("Could not connect to verification service.");
    }
  }, [itemId, lostItemId, onTraces, user.uid]);

  const initSession = useCallback(async () => {
    if (!itemId) return;
    setErrorMsg("");
    try {
      const [itemRes, resumeRes] = await Promise.all([
        fetch(`/api/items/${encodeURIComponent(itemId)}`),
        fetch(
          `/api/verify/start?found_item_id=${encodeURIComponent(itemId)}&claimant_uid=${encodeURIComponent(user.uid)}`,
          { cache: "no-store" },
        ),
      ]);

      if (itemRes.ok) {
        const iData = await itemRes.json();
        setItem(iData.item as PublicItem);
      }

      if (resumeRes.ok) {
        const rData = await resumeRes.json().catch(() => ({}));
        if (rData.session) {
          const loadedSession = rData.session as VerificationSession;
          setSession(loadedSession);
          if (rData.recovery_ticket) {
            const ticket = rData.recovery_ticket as HandoffRecord;
            setRecoveryTicket(ticket);
            setOtpInput(ticket.otp_code);
          }
          setAttemptsRemaining(
            typeof rData.attempts_remaining === "number" ? rData.attempts_remaining : 3,
          );
          if (
            loadedSession.status === "ESCALATED_ADMIN" &&
            loadedSession.escalation_source === "USER_REQUESTED" &&
            loadedSession.ticket_code
          ) {
            setEscalateResult({
              ticket_code: loadedSession.ticket_code,
              assigned_desk: loadedSession.assigned_desk ?? "Campus Security Desk",
              message: `Sent to Campus Management (${loadedSession.ticket_code}).`,
            });
          }
          return;
        }
      }

      await startFreshSession();
    } catch {
      setErrorMsg("Could not connect to verification service.");
    }
  }, [itemId, startFreshSession, user.uid]);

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
          answer:
            answer.trim() ||
            (secondaryNote.trim()
              ? `Supplemental secondary proof submitted: ${secondaryNote.trim()}`
              : "Supplemental proof image attached."),
          secondary_proof_note: secondaryNote.trim() || undefined,
          secondary_proof_base64: secondaryBase64,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Verification evaluation failed.");
      }

      const updatedSession = data.session as VerificationSession;
      setSession(updatedSession);
      if (typeof data.attempts_remaining === "number") {
        setAttemptsRemaining(data.attempts_remaining);
      } else if (updatedSession.status === "REJECTED") {
        setAttemptsRemaining((prev) => Math.max(0, prev - 1));
      }
      if (data.recovery_ticket) {
        const ticket = data.recovery_ticket as HandoffRecord;
        setRecoveryTicket(ticket);
        setOtpInput(ticket.otp_code);
      }
      onTraces((data.traces ?? []) as AgentTraceEvent[]);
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

  async function handleConfirmHandover(customOtp?: string) {
    if (!recoveryTicket) return;
    const otpToSubmit = (customOtp ?? otpInput ?? recoveryTicket.otp_code).trim();
    if (!/^\d{4}$/.test(otpToSubmit)) {
      setErrorMsg("Enter a valid 4-digit OTP code to confirm handover.");
      return;
    }

    setErrorMsg("");
    setConfirming(true);
    try {
      const res = await fetch("/api/recovery/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recovery_id: recoveryTicket.id,
          otp: otpToSubmit,
        }),
      });
      const data = await res.json().catch(() => ({}));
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
      const data = await res.json().catch(() => ({}));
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
  const hasPhoto = Boolean(item?.image_data_url);
  const maskedCount = hasPhoto ? Math.max(0, item?.pii_redacted_count ?? 0) : 0;

  const canSubmitEvidence =
    session?.status === "IN_PROGRESS" ||
    (session?.status === "ESCALATED_ADMIN" &&
      !session.account_flagged &&
      session.escalation_source !== "USER_REQUESTED");

  const showManagementOption =
    session &&
    session.status !== "VERIFIED" &&
    session.escalation_source !== "USER_REQUESTED";

  const highlightManagementEscape =
    session?.status === "REJECTED" ||
    session?.status === "ESCALATED_ADMIN" ||
    attemptsRemaining === 0;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <section
        aria-labelledby="verify-room-heading"
        className="rounded-2xl bg-[#111114] border border-white/10 p-5 sm:p-8 space-y-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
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

          <div className="flex items-center gap-2 shrink-0">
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
            {session?.status === "REJECTED" ? (
              <button
                type="button"
                onClick={() => void startFreshSession()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-200 transition"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Retry</span>
              </button>
            ) : null}
          </div>
        </div>

        {hasPhoto && item?.image_data_url ? (
          <div className="relative aspect-[16/10] w-full max-w-md rounded-xl overflow-hidden bg-[#09090B] border border-white/10">
            <img
              src={item.image_data_url}
              alt={`Clear product preview for ${item.public_summary.title}${maskedCount > 0 ? " with masked clues" : ""}`}
              width={480}
              height={300}
              className="w-full h-full object-cover object-center"
            />
            <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-zinc-950/85 border border-white/15 px-2.5 py-1 text-[11px] font-medium text-zinc-100">
              <Eye className="w-3 h-3 text-emerald-300" aria-hidden="true" />
              <span>
                {maskedCount > 0
                  ? `Product Visible · ${maskedCount} ${maskedCount === 1 ? "Detail" : "Details"} Masked`
                  : "Product Visible · Verified Clear"}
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
                    ? "bg-indigo-600 text-white ml-6 sm:ml-8"
                    : msg.role === "system"
                      ? "bg-white/5 text-zinc-300 text-xs border border-white/10"
                      : "bg-[#111114] text-zinc-100 border border-white/10 mr-6 sm:mr-8"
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

        {canSubmitEvidence ? (
          <form onSubmit={handleRespond} className="space-y-4">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="verify-answer"
                  className="block text-sm font-medium text-zinc-100"
                >
                  {session?.status === "ESCALATED_ADMIN"
                    ? "Add Additional Details or Secondary Proof to Boost Confidence"
                    : "Open-Ended Ownership Answer"}
                </label>
                <VoiceInputButton
                  compact
                  disabled={submitting}
                  label="Speak ownership verification answer"
                  onTranscript={(text) => setAnswer((prev) => (prev ? `${prev} ${text}` : text))}
                />
              </div>
              <p className="text-xs text-zinc-400 mb-1.5">
                Type or tap Speak to answer (scratches, stickers, straps, or ID details).
              </p>
              <textarea
                id="verify-answer"
                rows={3}
                required={!secondaryNote.trim() && !secondaryBase64}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="Describe subtle scratches, stickers, attached straps, contents, or ID details..."
                className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-400"
              />
            </div>

            <div className="rounded-xl bg-[#09090B] border border-white/10 p-4 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                Upload Secondary Proof (0–15 pts)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor="secondary-proof-note"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Invoice / Serial / Lockscreen Note
                    </label>
                    <VoiceInputButton
                      compact
                      disabled={submitting}
                      label="Dictate secondary proof note"
                      onTranscript={(text) =>
                        setSecondaryNote((prev) => (prev ? `${prev} ${text}` : text))
                      }
                    />
                  </div>
                  <input
                    id="secondary-proof-note"
                    type="text"
                    value={secondaryNote}
                    onChange={(e) => setSecondaryNote(e.target.value)}
                    placeholder="e.g., AppleCare receipt, lockscreen photo"
                    className="w-full rounded-lg border border-white/10 bg-[#111114] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-400"
                  />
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

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={
                  submitting ||
                  (answer.trim().length < 2 &&
                    secondaryNote.trim().length < 3 &&
                    !secondaryBase64)
                }
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>
                  {submitting
                    ? "Scoring Rubric..."
                    : session?.status === "ESCALATED_ADMIN"
                      ? "Re-Score with Secondary Proof"
                      : "Submit Blind Evidence"}
                </span>
              </button>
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
                "Claim queued for Campus Security Management verification. You can add secondary proof above or view Admin status."}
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

        {showManagementOption ? (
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
                    ? "Request human review and bring ID or proof in person to the Security Desk."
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
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="mgmt-contact"
                        className="block text-xs font-medium text-zinc-200"
                      >
                        Phone, Campus Email, or Roll Number
                      </label>
                      <VoiceInputButton
                        compact
                        disabled={escalating}
                        label="Dictate student contact info"
                        onTranscript={(text) =>
                          setEscalateContact((prev) => (prev ? `${prev} ${text}` : text))
                        }
                      />
                    </div>
                    <input
                      id="mgmt-contact"
                      type="text"
                      required
                      minLength={3}
                      maxLength={120}
                      value={escalateContact}
                      onChange={(e) => setEscalateContact(e.target.value)}
                      placeholder="e.g., 2024CS042 · +91-98XXX-XXXXX"
                      className="w-full rounded-lg border border-white/10 bg-[#111114] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-400"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="mgmt-proof-note"
                        className="block text-xs font-medium text-zinc-200"
                      >
                        Optional In-Person Proof Note
                      </label>
                      <VoiceInputButton
                        compact
                        disabled={escalating}
                        label="Dictate in-person proof note"
                        onTranscript={(text) =>
                          setEscalateProofNote((prev) => (prev ? `${prev} ${text}` : text))
                        }
                      />
                    </div>
                    <input
                      id="mgmt-proof-note"
                      type="text"
                      maxLength={500}
                      value={escalateProofNote}
                      onChange={(e) => setEscalateProofNote(e.target.value)}
                      placeholder="e.g., Can unlock device or show purchase invoice at desk"
                      className="w-full rounded-lg border border-white/10 bg-[#111114] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-400"
                    />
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
                      disabled={escalating}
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
                    className="w-full rounded-lg border border-white/10 bg-[#111114] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-400"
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
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label
                    htmlFor="handoff-otp-input"
                    className="block text-[11px] font-medium text-zinc-300 mb-1"
                  >
                    Enter 4-Digit Pickup OTP
                  </label>
                  <input
                    id="handoff-otp-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    className="w-28 rounded-lg border border-white/15 bg-[#09090B] px-3 py-2 text-sm font-mono font-bold text-white text-center tracking-widest"
                  />
                </div>
                <button
                  type="button"
                  disabled={confirming}
                  onClick={() => void handleConfirmHandover()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {confirming ? "Verifying OTP..." : "Confirm Handover (Simulate Scan)"}
                  </span>
                </button>
              </div>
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
  );
}

/**
 * TraceBack Blind Verification Room (`/verify/[id]`).
 */
export default function VerifyRoomPage() {
  const [liveTraces, setLiveTraces] = useState<AgentTraceEvent[]>([]);

  const handleTraces = useCallback((traces: AgentTraceEvent[], replace = false) => {
    setLiveTraces((prev) => (replace ? traces : [...traces, ...prev]));
  }, []);

  return (
    <AppShell externalTraces={liveTraces}>
      <Suspense
        fallback={
          <div className="min-h-[40vh] flex items-center justify-center text-sm text-zinc-400">
            Loading Blind Verification Room...
          </div>
        }
      >
        <VerifyRoomContent onTraces={handleTraces} />
      </Suspense>
    </AppShell>
  );
}
