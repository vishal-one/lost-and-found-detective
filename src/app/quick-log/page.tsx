"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import QRCode from "qrcode";
import { Camera, CheckCircle2, Lock, Printer, QrCode } from "lucide-react";
import campusZonesRaw from "@/data/campusZones.json";
import { AppShell } from "@/components/AppShell";
import { compressImageToWebP, type CompressedImageResult } from "@/lib/client/imageCompression";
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
  const lockedZone = CAMPUS_ZONES.find((z) => z.id === lockedZoneId) ?? CAMPUS_ZONES[0]!;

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
        // Ignore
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
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Quick log failed.");
      }
      setLoggedItem(data.item as PublicItem);
      setTraces((data.traces ?? []) as AgentTraceEvent[]);
      setDescription("");
      setCompressed(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Quick log failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AppShell externalTraces={traces}>
      <div className="max-w-4xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          aria-labelledby="quick-log-heading"
          className="lg:col-span-7 rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Guard 5-Second QR Desk Mode
              </p>
              <h2 id="quick-log-heading" className="text-xl font-extrabold text-white">
                Instant Found-Item Drop Intake
              </h2>
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-900 text-emerald-100 border border-emerald-600 text-xs font-extrabold">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Locked Zone: {lockedZone.name}
            </span>
          </div>

          <form onSubmit={handleQuickSubmit} className="space-y-4">
            <div className="rounded-xl bg-slate-950 border border-slate-700 p-4 space-y-3">
              <label
                htmlFor="quick-camera-input"
                className="block text-sm font-bold text-slate-100 flex items-center gap-2"
              >
                <Camera className="w-4 h-4 text-amber-300" aria-hidden="true" />
                <span>Snap Found Item Photo (Auto-WebP &amp; PII Redact)</span>
              </label>
              <input
                id="quick-camera-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={handleCameraCapture}
                className="block w-full text-xs text-slate-200 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-extrabold file:bg-amber-400 file:text-slate-950"
              />
              {compressed ? (
                <p className="text-xs font-semibold text-emerald-300">
                  Captured &amp; compressed to {Math.round(compressed.byteSize / 1024)} KB WebP
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="quick-note" className="block text-sm font-bold text-slate-100 mb-1">
                Short Desk Note (Optional if photo attached)
              </label>
              <input
                id="quick-note"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g., Black Casio calculator turned in by student"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400"
              />
            </div>

            {errorMsg ? (
              <p role="alert" className="p-2.5 rounded bg-rose-950 text-rose-100 text-xs font-bold">
                {errorMsg}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-extrabold"
            >
              {submitting ? "Logging & Matching..." : "1-Tap Log Found Item"}
            </button>

            <div aria-live="polite">
              {loggedItem ? (
                <div className="p-3.5 rounded-lg bg-emerald-950 border border-emerald-700 text-emerald-100 text-xs space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    Logged: {loggedItem.public_summary.title}
                  </p>
                  <p>
                    Status: {loggedItem.status} • PII Masked: {loggedItem.pii_redacted_count}
                  </p>
                </div>
              ) : null}
            </div>
          </form>
        </section>

        {/* Printable Desk QR Code Generator */}
        <section
          aria-labelledby="desk-qr-heading"
          className="lg:col-span-5 rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4"
        >
          <h2 id="desk-qr-heading" className="text-lg font-bold text-white flex items-center gap-2">
            <QrCode className="w-5 h-5 text-amber-300" aria-hidden="true" />
            Printable Guard Desk QR
          </h2>
          <p className="text-xs text-slate-300">
            Print and tape this QR code at any campus security desk for zero-login 5-second drop
            logging.
          </p>

          <div>
            <label htmlFor="qr-zone-select" className="block text-xs font-bold text-slate-200 mb-1">
              Select Security Desk / Zone
            </label>
            <select
              id="qr-zone-select"
              value={qrGeneratorZone}
              onChange={(e) => setQrGeneratorZone(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            >
              {CAMPUS_ZONES.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>

          {deskQrUrl ? (
            <div className="flex flex-col items-center gap-3 p-4 rounded-xl bg-slate-950 border border-slate-700">
              <img
                src={deskQrUrl}
                alt={`Printable Guard Quick-Log QR code for ${qrGeneratorZone}`}
                className="w-40 h-40 rounded bg-white p-2"
              />
              <p className="text-xs font-mono text-amber-300">/quick-log?zone={qrGeneratorZone}</p>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold"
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
 * View 4: Guard 5-Second QR Desk Mode (`/quick-log`).
 */
export default function QuickLogPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center text-sm">
          Loading Guard Desk QR Mode...
        </div>
      }
    >
      <QuickLogInner />
    </Suspense>
  );
}
