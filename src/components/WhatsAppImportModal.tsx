"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { MessageSquareText, Sparkles, X } from "lucide-react";
import { VoiceInputButton } from "@/components/VoiceInputButton";
import { SAMPLE_WHATSAPP_CHAT } from "@/data/demoSeed";
import { formatZoneName } from "@/lib/formatters";
import type { AgentTraceEvent, CampusZone, MatchCandidate, PublicItem } from "@/schemas/detective";

interface WhatsAppImportModalProps {
  open: boolean;
  zones: CampusZone[];
  reporterUid: string;
  onClose: () => void;
  onImported: (result: {
    ignored_messages_count: number;
    extracted_items: PublicItem[];
    instant_matches: MatchCandidate[];
    traces: AgentTraceEvent[];
  }) => void;
}

/**
 * Accessible modal for importing unstructured campus WhatsApp chat logs, pre-equipped with
 * a 1-click "Load Sample Hostel Chat" button for rapid batch extraction + matching.
 */
export function WhatsAppImportModal({
  open,
  zones,
  reporterUid,
  onClose,
  onImported,
}: WhatsAppImportModalProps) {
  const [rawChat, setRawChat] = useState<string>("");
  const [defaultZone, setDefaultZone] = useState<string>("MAIN_GATE_SECURITY");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    textareaRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg("");
    setSubmitting(true);

    try {
      const res = await fetch("/api/whatsapp-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          raw_chat: rawChat,
          default_zone: defaultZone,
          reporter_uid: reporterUid,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "WhatsApp import failed.");
      }
      onImported(data);
      setRawChat("");
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not parse WhatsApp chat.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="wa-modal-title"
      className="no-print fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto overscroll-contain"
    >
      <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-[#111114] border border-white/10 shadow-2xl p-5 sm:p-6 space-y-4 my-auto">
        <div className="flex items-center justify-between gap-2">
          <h2 id="wa-modal-title" className="text-lg font-bold text-white flex items-center gap-2">
            <MessageSquareText className="w-5 h-5 text-indigo-400" aria-hidden="true" />
            Import WhatsApp Chat
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close WhatsApp import modal"
            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <p className="text-sm text-zinc-300">
          TraceBack filters memes, banter, and spam from messy campus WhatsApp exports, extracting
          genuine Lost/Found reports and triggering instant spatial matching.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="wa-chat-input" className="text-sm font-medium text-zinc-100">
              Raw WhatsApp Chat Transcript
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <VoiceInputButton
                compact
                disabled={submitting}
                label="Dictate WhatsApp chat log"
                onTranscript={(text) => setRawChat((prev) => (prev ? `${prev}\n${text}` : text))}
              />
              <button
                type="button"
                onClick={() => setRawChat(SAMPLE_WHATSAPP_CHAT)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-200 border border-indigo-400/30 text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Load Sample Hostel Chat</span>
              </button>
            </div>
          </div>

          <textarea
            ref={textareaRef}
            id="wa-chat-input"
            rows={8}
            required
            value={rawChat}
            onChange={(e) => setRawChat(e.target.value)}
            placeholder="Paste messy WhatsApp group chat lines here..."
            className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-400 focus-visible:ring-2 focus-visible:ring-indigo-400"
          />

          <div className="max-w-xs">
            <label
              htmlFor="wa-default-zone"
              className="block text-sm font-medium text-zinc-100 mb-1"
            >
              Fallback Campus Zone
            </label>
            <select
              id="wa-default-zone"
              value={defaultZone}
              onChange={(e) => setDefaultZone(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-zinc-100"
            >
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {formatZoneName(z.id)}
                </option>
              ))}
            </select>
          </div>

          {errorMsg ? (
            <p
              role="alert"
              className="text-sm font-medium text-rose-200 bg-rose-500/15 border border-rose-500/30 p-3 rounded-xl"
            >
              {errorMsg}
            </p>
          ) : null}

          <div className="flex justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 text-sm font-medium border border-white/10 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || rawChat.trim().length < 10}
              className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold transition"
            >
              {submitting ? "Filtering & Matching..." : "Extract & Run Match"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
