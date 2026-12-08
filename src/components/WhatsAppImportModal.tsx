"use client";

import { useState, type FormEvent } from "react";
import { MessageSquareText, Sparkles, X } from "lucide-react";
import { SAMPLE_WHATSAPP_CHAT } from "@/data/demoSeed";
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
      const data = await res.json();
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
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl rounded-xl bg-slate-900 border border-slate-700 shadow-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="wa-modal-title" className="text-lg font-bold text-white flex items-center gap-2">
            <MessageSquareText className="w-5 h-5 text-amber-300" aria-hidden="true" />
            Import WhatsApp Chaos
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close WhatsApp import modal"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <p className="text-sm text-slate-300">
          Agent 1 filters memes, banter, and spam from messy hostel/campus WhatsApp exports,
          extracting genuine Hinglish &amp; English Lost/Found reports and triggering instant
          matches.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="wa-chat-input" className="text-sm font-semibold text-slate-100">
              Raw WhatsApp Chat Transcript
            </label>
            <button
              type="button"
              onClick={() => setRawChat(SAMPLE_WHATSAPP_CHAT)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Load Sample Hostel Chat</span>
            </button>
          </div>

          <textarea
            id="wa-chat-input"
            rows={8}
            required
            value={rawChat}
            onChange={(e) => setRawChat(e.target.value)}
            placeholder="Paste messy WhatsApp group chat lines here..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-amber-400"
          />

          <div className="max-w-xs">
            <label
              htmlFor="wa-default-zone"
              className="block text-sm font-semibold text-slate-100 mb-1"
            >
              Fallback Campus Zone
            </label>
            <select
              id="wa-default-zone"
              value={defaultZone}
              onChange={(e) => setDefaultZone(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            >
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>

          {errorMsg ? (
            <p
              role="alert"
              className="text-sm font-semibold text-rose-200 bg-rose-950 p-2.5 rounded"
            >
              {errorMsg}
            </p>
          ) : null}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-semibold border border-slate-600"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || rawChat.trim().length < 10}
              className="px-5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-bold"
            >
              {submitting ? "Filtering & Matching..." : "Extract & Run Autonomous Match"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
