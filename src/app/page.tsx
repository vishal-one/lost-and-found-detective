"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import {
  BellRing,
  CheckCheck,
  Compass,
  MessageSquareText,
  Mic,
  MicOff,
  ScanSearch,
  ShieldCheck,
  UploadCloud,
} from "lucide-react";
import campusZonesRaw from "@/data/campusZones.json";
import { AppShell } from "@/components/AppShell";
import { EvidenceCardGrid } from "@/components/EvidenceCardGrid";
import { PanicModeDrawer } from "@/components/PanicModeDrawer";
import { WhatsAppImportModal } from "@/components/WhatsAppImportModal";
import { compressImageToWebP, type CompressedImageResult } from "@/lib/client/imageCompression";
import { DEMO_USER_PROFILE } from "@/lib/firebase/client";
import type {
  AgentTraceEvent,
  CampusZone,
  CctvRequestSlip,
  MatchCandidate,
  NotificationRecord,
  PublicItem,
  ReportType,
} from "@/schemas/detective";

const CAMPUS_ZONES: CampusZone[] = campusZonesRaw as CampusZone[];

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
}

function getLocalIsoNowInput(): string {
  const d = new Date();
  const offsetMs = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - offsetMs).toISOString().slice(0, 16);
}

/**
 * View 1: Home & Intake Hub (`/`).
 * Features two prominent CTAs ("I Lost Something" / "I Found Something"), <20s drag/drop
 * WebP compressed intake, Web Speech API voice input, WhatsApp Chaos modal,
 * Panic Mode Emergency Drawer, and live proactive alerts.
 */
export default function HomePage() {
  const [reportType, setReportType] = useState<ReportType>("LOST");
  const [zoneId, setZoneId] = useState<string>(CAMPUS_ZONES[0]?.id ?? "LECTURE_HALL_1");
  const [eventLocalTime, setEventLocalTime] = useState<string>(getLocalIsoNowInput);
  const [description, setDescription] = useState<string>("");
  const [compressedImage, setCompressedImage] = useState<CompressedImageResult | null>(null);
  const [compressionInfo, setCompressionInfo] = useState<string>("");
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [listening, setListening] = useState<boolean>(false);
  const [voiceNote, setVoiceNote] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  const [items, setItems] = useState<PublicItem[]>([]);
  const [matches, setMatches] = useState<MatchCandidate[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [liveTraces, setLiveTraces] = useState<AgentTraceEvent[]>([]);
  const [intakeFeedback, setIntakeFeedback] = useState<string>("");
  const [lastPiiCount, setLastPiiCount] = useState<number | null>(null);

  const [whatsAppOpen, setWhatsAppOpen] = useState<boolean>(false);
  const [panicOpen, setPanicOpen] = useState<boolean>(false);
  const [panicItem, setPanicItem] = useState<PublicItem | null>(null);
  const [panicSlip, setPanicSlip] = useState<CctvRequestSlip | null>(null);

  const refreshData = useCallback(async () => {
    try {
      const [itemsRes, matchesRes, notifRes, tracesRes] = await Promise.all([
        fetch("/api/items"),
        fetch("/api/matches"),
        fetch("/api/notifications"),
        fetch("/api/traces"),
      ]);
      if (itemsRes.ok) {
        const d = await itemsRes.json();
        setItems((d.items ?? []) as PublicItem[]);
      }
      if (matchesRes.ok) {
        const d = await matchesRes.json();
        setMatches((d.matches ?? []) as MatchCandidate[]);
      }
      if (notifRes.ok) {
        const d = await notifRes.json();
        setNotifications((d.notifications ?? []) as NotificationRecord[]);
      }
      if (tracesRes.ok) {
        const d = await tracesRes.json();
        setLiveTraces((d.traces ?? []) as AgentTraceEvent[]);
      }
    } catch {
      // Non-fatal in offline test runs
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  async function processFile(file: File) {
    setErrorMsg("");
    try {
      const result = await compressImageToWebP(file);
      setCompressedImage(result);
      setCompressionInfo(
        `Compressed to ${Math.round(result.byteSize / 1024)} KB WebP (from ${Math.round(result.originalByteSize / 1024)} KB, ${result.width}×${result.height}px)`,
      );
    } catch (err) {
      setCompressedImage(null);
      setCompressionInfo("");
      setErrorMsg(err instanceof Error ? err.message : "Could not process image.");
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      void processFile(file);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  }

  function handleVoiceDictation() {
    setVoiceNote("");
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstanceLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstanceLike;
    };
    const SpeechRec = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceNote("Voice dictation is unavailable in this browser; please type details below.");
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    setListening(true);

    recognition.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setDescription((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => {
      setListening(false);
      setVoiceNote("Microphone capture could not complete. You can continue typing.");
    };
    recognition.onend = () => {
      setListening(false);
    };
    recognition.start();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg("");
    setIntakeFeedback("");
    setSubmitting(true);

    try {
      const parsedDate = eventLocalTime ? new Date(eventLocalTime) : new Date();
      const isoTimestamp = Number.isNaN(parsedDate.getTime())
        ? new Date().toISOString()
        : parsedDate.toISOString();

      const res = await fetch("/api/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          report_type: reportType,
          zone_id: zoneId,
          event_timestamp: isoTimestamp,
          description: description.trim(),
          image_base64: compressedImage?.base64,
          image_mime_type: compressedImage?.mimeType,
          reporter_uid: DEMO_USER_PROFILE.uid,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Intake submission failed.");
      }

      const createdItem = data.item as PublicItem;
      const piiCount = Number(data.pii_redacted_count ?? 0);
      setLastPiiCount(piiCount);
      setLiveTraces((prev) => [...((data.traces ?? []) as AgentTraceEvent[]), ...prev]);
      setIntakeFeedback(
        `Logged ${createdItem.report_type} report "${createdItem.public_summary.title}" • PII Protected: ${piiCount} fields auto-redacted • ${((data.matches ?? []) as MatchCandidate[]).length} match(es) discovered.`,
      );

      if (createdItem.report_type === "LOST" && createdItem.urgency.level === "CRITICAL") {
        setPanicItem(createdItem);
        setPanicSlip((data.cctv_slip ?? null) as CctvRequestSlip | null);
        setPanicOpen(true);
      }

      setDescription("");
      setCompressedImage(null);
      setCompressionInfo("");
      await refreshData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not submit report.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMarkNotificationsRead() {
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mark_all: true }),
      });
      if (res.ok) {
        const d = await res.json();
        setNotifications((d.notifications ?? []) as NotificationRecord[]);
      }
    } catch {
      // Ignore
    }
  }

  const unreadAlerts = notifications.filter((n) => !n.read);

  return (
    <AppShell externalTraces={liveTraces}>
      <div className="space-y-8">
        {/* Hero CTAs */}
        <section
          aria-labelledby="hub-hero-heading"
          className="rounded-2xl bg-slate-900 border border-slate-800 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5"
        >
          <div className="space-y-2 max-w-2xl">
            <h2 id="hub-hero-heading" className="text-2xl font-extrabold text-white">
              Report Lost or Found Property in Under 20 Seconds
            </h2>
            <p className="text-sm text-slate-300">
              One unified Gemini Vision pass seals micro-defects for blind ownership verification,
              masks PII bounding boxes automatically, and correlates spatial campus drift.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              aria-pressed={reportType === "LOST"}
              onClick={() => setReportType("LOST")}
              className={`px-5 py-3 rounded-xl text-sm font-extrabold border transition focus-visible:ring-2 focus-visible:ring-amber-400 ${
                reportType === "LOST"
                  ? "bg-amber-400 text-slate-950 border-amber-300"
                  : "bg-slate-800 text-white border-slate-700 hover:bg-slate-700"
              }`}
            >
              I Lost Something
            </button>
            <button
              type="button"
              aria-pressed={reportType === "FOUND"}
              onClick={() => setReportType("FOUND")}
              className={`px-5 py-3 rounded-xl text-sm font-extrabold border transition focus-visible:ring-2 focus-visible:ring-amber-400 ${
                reportType === "FOUND"
                  ? "bg-emerald-700 text-white border-emerald-500"
                  : "bg-slate-800 text-white border-slate-700 hover:bg-slate-700"
              }`}
            >
              I Found Something
            </button>
            <button
              type="button"
              onClick={() => setWhatsAppOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/60 text-sm font-bold focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <MessageSquareText className="w-4 h-4" aria-hidden="true" />
              <span>Import WhatsApp Chaos</span>
            </button>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Frictionless Intake Form */}
          <section
            aria-labelledby="intake-form-heading"
            className="lg:col-span-7 rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="intake-form-heading" className="text-lg font-bold text-white">
                {reportType === "LOST" ? "Report Missing Item" : "Log Found Item"}
              </h2>
              {lastPiiCount !== null ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-900 text-emerald-100 border border-emerald-600 text-xs font-bold">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  PII Protected: {lastPiiCount} fields auto-redacted
                </span>
              ) : null}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Drag/drop + WebP Upload */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`rounded-xl border-2 border-dashed p-4 transition ${
                  dragActive ? "border-amber-400 bg-slate-800" : "border-slate-700 bg-slate-950/70"
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="intake-photo"
                      className="block text-sm font-bold text-slate-100"
                    >
                      Item Photo (Drag &amp; Drop or Select • Auto-compressed &lt;600 KB WebP)
                    </label>
                    <p className="text-xs text-slate-300">
                      Sensitive faces, ID numbers, and card details are masked before public
                      listing.
                    </p>
                  </div>
                  <UploadCloud className="w-6 h-6 text-amber-300 shrink-0" aria-hidden="true" />
                </div>

                <input
                  id="intake-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="mt-3 block w-full text-xs text-slate-200 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-extrabold file:bg-amber-400 file:text-slate-950 hover:file:bg-amber-300"
                />
                {compressionInfo ? (
                  <p className="mt-2 text-xs font-semibold text-emerald-300">{compressionInfo}</p>
                ) : null}
                {compressedImage ? (
                  <div className="mt-3 flex items-center gap-3">
                    <img
                      src={compressedImage.dataUrl}
                      alt="Compressed WebP preview"
                      className="w-16 h-16 rounded-lg object-cover border border-slate-700"
                    />
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-900 text-emerald-100 text-xs font-bold border border-emerald-700">
                      PII Auto-Redaction Armed
                    </span>
                  </div>
                ) : null}
              </div>

              {/* 1-Tap Zone Selector + Dropdown + Timestamp */}
              <div className="space-y-2">
                <span className="block text-xs font-bold uppercase tracking-wider text-slate-300">
                  1-Tap Campus Zone
                </span>
                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label="Quick campus zones"
                >
                  {CAMPUS_ZONES.map((z) => (
                    <button
                      key={z.id}
                      type="button"
                      aria-pressed={zoneId === z.id}
                      onClick={() => setZoneId(z.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold border focus-visible:ring-2 focus-visible:ring-amber-400 ${
                        zoneId === z.id
                          ? "bg-amber-400 text-slate-950 border-amber-300"
                          : "bg-slate-800 text-slate-100 border-slate-700 hover:bg-slate-700"
                      }`}
                    >
                      {z.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="intake-zone"
                    className="block text-sm font-semibold text-slate-100 mb-1"
                  >
                    Campus Zone
                  </label>
                  <select
                    id="intake-zone"
                    value={zoneId}
                    onChange={(e) => setZoneId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  >
                    {CAMPUS_ZONES.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} ({z.type.replace("_", " ")})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="intake-timestamp"
                    className="block text-sm font-semibold text-slate-100 mb-1"
                  >
                    Event Timestamp
                  </label>
                  <input
                    id="intake-timestamp"
                    type="datetime-local"
                    value={eventLocalTime}
                    onChange={(e) => setEventLocalTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  />
                </div>
              </div>

              {/* Description + Voice-to-Text */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="intake-description"
                    className="block text-sm font-semibold text-slate-100"
                  >
                    Description &amp; Identifying Clues (English / Hinglish)
                  </label>
                  <button
                    type="button"
                    onClick={handleVoiceDictation}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-600 text-xs font-bold focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    {listening ? (
                      <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{listening ? "Listening..." : "Voice Dictation"}</span>
                  </button>
                </div>
                <textarea
                  id="intake-description"
                  rows={3}
                  maxLength={1000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe color, brand, and any micro-scratches, stickers, or card details..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400"
                />
                {voiceNote ? <p className="mt-1 text-xs text-amber-300">{voiceNote}</p> : null}
              </div>

              {errorMsg ? (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-rose-950 border border-rose-700 text-rose-100 text-sm font-semibold"
                >
                  {errorMsg}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-sm font-extrabold focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <ScanSearch className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? "Running Agent Pipeline..." : "Submit to Detective"}</span>
                </button>
                <Link
                  href="/explore"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-sm font-semibold"
                >
                  <Compass className="w-4 h-4 text-amber-300" aria-hidden="true" />
                  <span>Explore Campus Map</span>
                </Link>
              </div>

              <div aria-live="polite">
                {intakeFeedback ? (
                  <p className="p-3 rounded-lg bg-emerald-950 border border-emerald-700 text-emerald-100 text-sm font-semibold">
                    {intakeFeedback}
                  </p>
                ) : null}
              </div>
            </form>
          </section>

          {/* Right Column: Proactive Alerts + Top Autonomous Matches */}
          <div className="lg:col-span-5 space-y-6">
            <section
              aria-labelledby="alerts-heading"
              className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="alerts-heading"
                  className="text-base font-bold text-white flex items-center gap-2"
                >
                  <BellRing className="w-4 h-4 text-amber-300" aria-hidden="true" />
                  Proactive Alerts ({unreadAlerts.length} unread)
                </h2>
                {unreadAlerts.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleMarkNotificationsRead()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 text-xs font-semibold"
                  >
                    <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mark all read</span>
                  </button>
                ) : null}
              </div>

              <div aria-live="polite" className="space-y-2.5 max-h-72 overflow-y-auto">
                {notifications.length === 0 ? (
                  <p className="text-sm text-slate-300">No proactive alerts yet.</p>
                ) : (
                  notifications.slice(0, 5).map((notif) => (
                    <article
                      key={notif.id}
                      className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                        notif.read
                          ? "bg-slate-950 border-slate-800 text-slate-300"
                          : "bg-slate-950 border-amber-500/70 text-slate-100"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-bold text-white text-sm">{notif.title}</h3>
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300 text-[10px] font-bold">
                          {notif.type}
                        </span>
                      </div>
                      <p className="text-slate-200">{notif.message}</p>
                      <Link
                        href={`/verify/${notif.related_item_id}`}
                        className="inline-block px-3 py-1 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold"
                      >
                        Open Verification Room
                      </Link>
                    </article>
                  ))
                )}
              </div>
            </section>

            <section
              aria-labelledby="hub-matches-heading"
              className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3"
            >
              <h2 id="hub-matches-heading" className="text-base font-bold text-white">
                Top Autonomous Matches ({matches.length})
              </h2>
              {matches.length === 0 ? (
                <p className="text-sm text-slate-300">No matches ranked yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {matches.slice(0, 3).map((m) => (
                    <article
                      key={m.id}
                      className="rounded-lg border border-slate-700 bg-slate-950 p-3 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-bold text-white text-sm">
                          {m.lost_item.public_summary.title} ↔ {m.found_item.public_summary.title}
                        </h3>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-900 text-emerald-100 border border-emerald-700 font-bold">
                          {Math.round(m.overall_score * 100)}%
                        </span>
                      </div>
                      <p className="text-slate-300">{m.drift_reason}</p>
                      <Link
                        href={`/verify/${m.found_item_id}`}
                        className="inline-block px-3 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-white font-bold"
                      >
                        Claim &amp; Blind Verify
                      </Link>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Public Spoiler-Free Evidence Preview */}
        <section aria-labelledby="recent-board-heading" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="recent-board-heading" className="text-lg font-bold text-white">
                Recent Spoiler-Free Public Cases ({items.length})
              </h2>
              <p className="text-sm text-slate-300">
                Public thumbnails are spoiler-blurred and all hidden micro-defects &amp; OCR
                identities remain locked server-side.
              </p>
            </div>
            <Link
              href="/explore"
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 text-sm font-bold"
            >
              View All &amp; Campus Map →
            </Link>
          </div>

          <EvidenceCardGrid items={items.slice(0, 6)} blurThumbnails />
        </section>
      </div>

      <WhatsAppImportModal
        open={whatsAppOpen}
        zones={CAMPUS_ZONES}
        reporterUid={DEMO_USER_PROFILE.uid}
        onClose={() => setWhatsAppOpen(false)}
        onImported={(res) => {
          setLiveTraces((prev) => [...res.traces, ...prev]);
          setIntakeFeedback(
            `WhatsApp Import: Ignored ${res.ignored_messages_count} banter messages, extracted ${res.extracted_items.length} reports, discovered ${res.instant_matches.length} instant matches.`,
          );
          void refreshData();
        }}
      />

      <PanicModeDrawer
        open={panicOpen}
        item={panicItem}
        cctvSlip={panicSlip}
        onClose={() => setPanicOpen(false)}
      />
    </AppShell>
  );
}
