"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import QRCode from "qrcode";
import { Camera, CheckCircle2, Lock, Printer, QrCode } from "lucide-react";
import campusZonesRaw from "@/data/campusZones.json";
import { AppShell } from "@/components/AppShell";
import { VoiceInputButton } from "@/components/VoiceInputButton";
import { compressImageToWebP, type CompressedImageResult } from "@/lib/client/imageCompression";
import { formatStatus, formatZoneName } from "@/lib/formatters";
import type { AgentTraceEvent, CampusZone, PublicItem } from "@/schemas/detective";

const CAMPUS_ZONES: CampusZone[] = campusZonesRaw as CampusZone[];

function normalizeDeskZone(rawZone: string | null): string {
  if (!rawZone) return "MAIN_GATE_SECURITY";
  if (rawZone === "MAIN_GATE_DESK") return "MAIN_GATE_SECURITY";
  return CAMPUS_ZONES.some((z) => z.id === rawZone) ? rawZone : "MAIN_GATE_SECURITY";
}

function QuickLogInner() {
  const searchParams = useSearchParams();
  const lockedZoneId = normalizeDeskZone(searchParams.get("zone"));
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [description, setDescription] = useState<string>("");
  const [compressed, setCompressed] = useState<CompressedImageResult | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [loggedItem, setLoggedItem] = useState<PublicItem | null>(null);
  const [traces, setTraces] = useState<AgentTraceEvent[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const [qrGeneratorZone, setQrGeneratorZone] = useState<string>(lockedZoneId);
  const [deskQrUrl, setDeskQrUrl] = useState<string>("");

  useEffect(() => {
    let active = true;
    async function makeDeskQr() {
      try {
        const origin =
          typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
        const url = `${origin}/quick-log?zone=${encodeURIComponent(qrGeneratorZone)}`;
        const dataUrl = await QRCode.toDataURL(url, { width: 160, margin: 1 });
        if (active) setDeskQrUrl(dataUrl);
      } catch {
        // Ignore QR generation errors
      }
    }
    void makeDeskQr();
    return () => {
      active = false;
    };
  }, [qrGeneratorZone]);

  async function handleCameraCapture(event: ChangeEvent<HTMLInputElement>) {
    setErrorMsg("");
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const res = await compressImageToWebP(file);
      setCompressed(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not process photo.");
    }
  }

  async function handleQuickSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          report_type: "FOUND",
          zone_id: lockedZoneId,
          description: description.trim(),
          image_base64: compressed?.base64,
          image_mime_type: compressed?.mimeType,
          reporter_uid: `desk-${lockedZoneId.toLowerCase()}`,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Quick log failed.");
      }
      setLoggedItem(data.item as PublicItem);
      setTraces((prev) => [...((data.traces ?? []) as AgentTraceEvent[]), ...prev]);
      setDescription("");
      setCompressed(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Quick log failed.");
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit = Boolean(compressed) || description.trim().length >= 5;

  return (
    <AppShell externalTraces={traces}>
      <div className="max-w-4xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          aria-labelledby="quick-log-heading"
          className="no-print lg:col-span-7 rounded-2xl bg-[#111114] border border-white/10 p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                Guard 5-Second QR Desk Mode
              </p>
              <h1 id="quick-log-heading" className="text-2xl font-bold text-white mt-0.5">
                Instant Found-Item Drop Intake
              </h1>
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-500/30 text-xs font-semibold">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              {formatZoneName(lockedZoneId)}
            </span>
          </div>

          <form onSubmit={handleQuickSubmit} className="space-y-4">
            <div className="rounded-xl bg-[#09090B] border border-white/10 p-4 space-y-3">
              <label
                htmlFor="quick-camera-input"
                className="flex items-center gap-2 text-sm font-medium text-zinc-100"
              >
                <Camera className="w-4 h-4 text-indigo-400" aria-hidden="true" />
                <span>Snap Found Item Photo (Auto-WebP &amp; PII Masking)</span>
              </label>
              <input
                ref={fileInputRef}
                id="quick-camera-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={handleCameraCapture}
                className="block w-full text-xs text-zinc-300 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-600 file:text-white hover:file:bg-indigo-500"
              />
              {compressed ? (
                <p className="font-mono text-xs text-emerald-300">
                  Captured &amp; compressed to {Math.round(compressed.byteSize / 1024)} KB WebP
                </p>
              ) : null}
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label htmlFor="quick-note" className="block text-sm font-medium text-zinc-100">
                  Short Desk Note (Optional if photo attached)
                </label>
                <VoiceInputButton
                  compact
                  disabled={submitting}
                  label="Dictate guard desk note"
                  onTranscript={(text) =>
                    setDescription((prev) => (prev ? `${prev} ${text}` : text))
                  }
                />
              </div>
              <input
                id="quick-note"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g., Black Casio calculator turned in by student"
                className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-400"
              />
            </div>

            {errorMsg ? (
              <p
                role="alert"
                className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs font-medium"
              >
                {errorMsg}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={submitting || !canSubmit}
              className="w-full py-2.5 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              {submitting ? "Logging & Matching..." : "1-Tap Log Found Item"}
            </button>

            <div aria-live="polite">
              {loggedItem ? (
                <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-100 text-xs space-y-1">
                  <p className="font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                    Logged: {loggedItem.public_summary.title}
                  </p>
                  <p>
                    Status: {formatStatus(loggedItem.status)} · PII/Clues Masked:{" "}
                    <span className="font-mono">{loggedItem.pii_redacted_count}</span>
                  </p>
                </div>
              ) : null}
            </div>
          </form>
        </section>

        {/* Printable Desk QR Code Generator */}
        <section
          aria-labelledby="desk-qr-heading"
          className="lg:col-span-5 rounded-2xl bg-[#111114] border border-white/10 p-5 sm:p-6 space-y-4 print:border-zinc-300 print:bg-white print:text-black"
        >
          <h2
            id="desk-qr-heading"
            className="text-lg font-bold text-white print:text-black flex items-center gap-2"
          >
            <QrCode className="w-5 h-5 text-indigo-400" aria-hidden="true" />
            Printable Guard Desk QR
          </h2>
          <p className="text-xs text-zinc-300 print:text-zinc-700">
            Print and place this QR code at any campus security desk for zero-login 5-second drop
            logging.
          </p>

          <div className="no-print">
            <label
              htmlFor="qr-zone-select"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Select Security Desk / Zone
            </label>
            <select
              id="qr-zone-select"
              value={qrGeneratorZone}
              onChange={(e) => setQrGeneratorZone(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-zinc-100"
            >
              {CAMPUS_ZONES.map((z) => (
                <option key={z.id} value={z.id}>
                  {formatZoneName(z.id)}
                </option>
              ))}
            </select>
          </div>

          {deskQrUrl ? (
            <div className="flex flex-col items-center gap-3 p-4 rounded-xl bg-[#09090B] border border-white/10 print:bg-white print:border-zinc-300">
              <p className="text-sm font-bold text-white print:text-black">
                {formatZoneName(qrGeneratorZone)}
              </p>
              <img
                src={deskQrUrl}
                alt={`Printable Guard Quick-Log QR code for ${formatZoneName(qrGeneratorZone)}`}
                width={160}
                height={160}
                className="w-40 h-40 rounded-lg bg-white p-2"
              />
              <p className="text-xs font-mono text-indigo-300 print:text-zinc-700 break-all text-center">
                /quick-log?zone={qrGeneratorZone}
              </p>
              <button
                type="button"
                onClick={() => window.print()}
                className="no-print inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Print Desk Poster</span>
              </button>
            </div>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}

/**
 * TraceBack Guard 5-Second QR Desk Mode (`/quick-log`).
 */
export default function QuickLogPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#09090B] text-zinc-300 flex items-center justify-center text-sm">
          Loading Guard Desk QR Mode...
        </div>
      }
    >
      <QuickLogInner />
    </Suspense>
  );
}
