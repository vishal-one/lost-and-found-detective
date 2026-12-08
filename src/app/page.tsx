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
  ArrowRight,
  BellRing,
  CheckCheck,
  CheckCircle2,
  Compass,
  Loader2,
  MessageSquareText,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import campusZonesRaw from "@/data/campusZones.json";
import { AppShell } from "@/components/AppShell";
import { EvidenceCardGrid } from "@/components/EvidenceCardGrid";
import { PanicModeDrawer } from "@/components/PanicModeDrawer";
import { VoiceInputButton } from "@/components/VoiceInputButton";
import { WhatsAppImportModal } from "@/components/WhatsAppImportModal";
import { compressImageToWebP, type CompressedImageResult } from "@/lib/client/imageCompression";
import { DEMO_USER_PROFILE } from "@/lib/firebase/client";
import { formatZoneName } from "@/lib/formatters";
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

const PIPELINE_STEPS = [
  "Analyzing visual traits",
  "Redacting PII",
  "Checking campus drift",
  "Matching",
] as const;

function getLocalIsoNowInput(): string {
  const d = new Date();
  const offsetMs = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - offsetMs).toISOString().slice(0, 16);
}

/**
 * TraceBack Intake Hub (`/`).
 * Loads public items, matches, and notifications cleanly without polling or blocking AI calls.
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
  const [activeStepIdx, setActiveStepIdx] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const [items, setItems] = useState<PublicItem[]>([]);
  const [matches, setMatches] = useState<MatchCandidate[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [liveTraces, setLiveTraces] = useState<AgentTraceEvent[]>([]);
  const [intakeFeedback, setIntakeFeedback] = useState<string>("");
  const [lastPiiCount, setLastPiiCount] = useState<number | null>(null);
  const [loadingInitial, setLoadingInitial] = useState<boolean>(true);

  const [whatsAppOpen, setWhatsAppOpen] = useState<boolean>(false);
  const [panicOpen, setPanicOpen] = useState<boolean>(false);
  const [panicItem, setPanicItem] = useState<PublicItem | null>(null);
  const [panicSlip, setPanicSlip] = useState<CctvRequestSlip | null>(null);

  const refreshData = useCallback(async () => {
    try {
      const [itemsRes, matchesRes, notifRes] = await Promise.all([
        fetch("/api/items"),
        fetch("/api/matches"),
        fetch("/api/notifications"),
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
    } catch {
      // Safe fallback in offline test runs
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Animate visual progress stepper only while a submission is actively running
  useEffect(() => {
    if (!submitting) {
      setActiveStepIdx(0);
      return;
    }
    const timer = setInterval(() => {
      setActiveStepIdx((prev) => (prev < PIPELINE_STEPS.length - 1 ? prev + 1 : prev));
    }, 550);
    return () => clearInterval(timer);
  }, [submitting]);

  async function processFile(file: File) {
    setErrorMsg("");
    try {
      const result = await compressImageToWebP(file);
      setCompressedImage(result);
      setCompressionInfo(
        `${Math.round(result.byteSize / 1024)} KB WebP (from ${Math.round(result.originalByteSize / 1024)} KB, ${result.width}×${result.height}px)`,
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
        `Logged "${createdItem.public_summary.title}" · ${piiCount} PII fields masked · ${((data.matches ?? []) as MatchCandidate[]).length} match(es) discovered.`,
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
        {/* Modern Obsidian Hero + Trust Strip */}
        <section
          aria-labelledby="hub-hero-heading"
          className="rounded-2xl bg-[#111114] border border-white/10 p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6"
        >
          <div className="space-y-3 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-400/30 text-xs font-semibold text-indigo-200">
              <Sparkles className="w-3.5 h-3.5 text-indigo-300" aria-hidden="true" />
              <span>TraceBack · Intelligent Campus Recovery</span>
            </div>

            <h1 id="hub-hero-heading" className="text-2xl sm:text-3xl font-bold text-white">
              Lost something on campus? Let AI trace it back.
            </h1>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Submit a quick photo or description. One unified vision pass masks sensitive PII,
              extracts sealed micro-defects for blind ownership verification, and computes campus
              drift probability.
            </p>

            {/* 3-Stat Trust Strip */}
            <div className="pt-1 flex flex-wrap items-center gap-3 text-xs font-medium text-zinc-200">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#09090B] border border-white/10">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                &lt; 20s Reporting
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#09090B] border border-white/10">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" aria-hidden="true" />
                Auto PII Shield
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#09090B] border border-white/10">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" aria-hidden="true" />5
                Autonomous Agents
              </span>
            </div>
          </div>

          {/* Segmented Mode Toggle + Secondary WhatsApp CTA */}
          <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-3 shrink-0">
            <div
              role="group"
              aria-label="Report mode"
              className="inline-flex p-1 rounded-xl bg-[#09090B] border border-white/10"
            >
              <button
                type="button"
                aria-pressed={reportType === "LOST"}
                onClick={() => setReportType("LOST")}
                className={`px-4 py-2.5 rounded-lg text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  reportType === "LOST"
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-zinc-300 hover:text-white hover:bg-white/5"
                }`}
              >
                I Lost Something
              </button>
              <button
                type="button"
                aria-pressed={reportType === "FOUND"}
                onClick={() => setReportType("FOUND")}
                className={`px-4 py-2.5 rounded-lg text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  reportType === "FOUND"
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-zinc-300 hover:text-white hover:bg-white/5"
                }`}
              >
                I Found Something
              </button>
            </div>

            <button
              type="button"
              onClick={() => setWhatsAppOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-100 border border-white/10 text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <MessageSquareText className="w-4 h-4 text-indigo-400" aria-hidden="true" />
              <span>Import WhatsApp Chat</span>
            </button>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Frictionless Intake Form */}
          <section
            aria-labelledby="intake-form-heading"
            className="lg:col-span-7 rounded-2xl bg-[#111114] border border-white/10 p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="intake-form-heading" className="text-xl font-bold text-white">
                {reportType === "LOST" ? "Report Missing Item" : "Log Found Item"}
              </h2>
              {lastPiiCount !== null ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-500/30 text-xs font-semibold">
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
                className={`rounded-xl border border-dashed p-4 transition-colors duration-200 ${
                  dragActive
                    ? "border-indigo-400 bg-indigo-500/10"
                    : "border-white/15 bg-[#09090B] hover:border-indigo-400/50"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="intake-photo"
                      className="block text-sm font-semibold text-zinc-100"
                    >
                      Item Photo (Drag &amp; Drop or Browse · Auto-WebP &lt; 600 KB)
                    </label>
                    <p className="text-xs text-zinc-400">
                      Sensitive faces, ID numbers, and card details are masked automatically.
                    </p>
                  </div>
                  <UploadCloud className="w-5 h-5 text-indigo-400 shrink-0" aria-hidden="true" />
                </div>

                <input
                  id="intake-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="mt-3 block w-full text-xs text-zinc-300 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-600 file:text-white hover:file:bg-indigo-500 cursor-pointer"
                />

                {compressionInfo ? (
                  <p className="mt-2 font-mono text-xs text-emerald-300">{compressionInfo}</p>
                ) : null}

                {compressedImage ? (
                  <div className="mt-3 flex items-center gap-3">
                    <img
                      src={compressedImage.dataUrl}
                      alt="Compressed WebP preview"
                      width={64}
                      height={64}
                      className="w-16 h-16 rounded-lg object-cover border border-white/10"
                    />
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-200 text-xs font-medium border border-emerald-500/30">
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                        aria-hidden="true"
                      />
                      PII Auto-Redaction Armed
                    </span>
                  </div>
                ) : null}
              </div>

              {/* 1-Tap Zone Selector + Dropdown + Timestamp */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  1-Tap Campus Zone
                </span>
                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label="Quick campus zones"
                >
                  {CAMPUS_ZONES.map((z) => {
                    const active = zoneId === z.id;
                    return (
                      <button
                        key={z.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setZoneId(z.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                          active
                            ? "bg-indigo-600 text-white border-indigo-500"
                            : "bg-[#09090B] text-zinc-300 border-white/10 hover:border-indigo-400/40 hover:text-white"
                        }`}
                      >
                        {formatZoneName(z.id)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="intake-zone"
                    className="block text-sm font-medium text-zinc-100 mb-1"
                  >
                    Campus Zone
                  </label>
                  <select
                    id="intake-zone"
                    name="zone_id"
                    value={zoneId}
                    onChange={(e) => setZoneId(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-zinc-100"
                  >
                    {CAMPUS_ZONES.map((z) => (
                      <option key={z.id} value={z.id}>
                        {formatZoneName(z.id)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="intake-timestamp"
                    className="block text-sm font-medium text-zinc-100 mb-1"
                  >
                    Event Timestamp
                  </label>
                  <input
                    id="intake-timestamp"
                    type="datetime-local"
                    value={eventLocalTime}
                    onChange={(e) => setEventLocalTime(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3 py-2 text-sm font-mono text-zinc-100"
                  />
                </div>
              </div>

              {/* Description + Cross-Browser Gemini Voice Dictation */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="intake-description"
                    className="block text-sm font-medium text-zinc-100"
                  >
                    Description &amp; Identifying Clues
                  </label>
                  <VoiceInputButton
                    compact
                    label="Dictate item description"
                    onTranscript={(text) =>
                      setDescription((prev) => (prev ? `${prev} ${text}` : text))
                    }
                  />
                </div>
                <textarea
                  id="intake-description"
                  name="description"
                  autoComplete="off"
                  rows={3}
                  maxLength={1000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe color, brand, and any micro-scratches, stickers, or card details…"
                  className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500"
                />
              </div>

              {/* Animated Progress Stepper during submission */}
              {submitting ? (
                <div
                  aria-live="polite"
                  className="rounded-xl bg-[#09090B] border border-indigo-500/30 p-3.5 space-y-2"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Running TraceBack Multi-Agent Pipeline</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {PIPELINE_STEPS.map((label, idx) => {
                      const done = idx < activeStepIdx;
                      const current = idx === activeStepIdx;
                      return (
                        <div
                          key={label}
                          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 ${
                            done
                              ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-200"
                              : current
                                ? "bg-indigo-500/20 border-indigo-400/50 text-indigo-200"
                                : "bg-white/5 border-white/10 text-zinc-400"
                          }`}
                        >
                          {done ? (
                            <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                          ) : null}
                          <span className="truncate">{label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {errorMsg ? (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-sm font-medium"
                >
                  {errorMsg}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <ScanSearch className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? "Tracing..." : "Run TraceBack Intake"}</span>
                </button>
                <Link
                  href="/explore"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 text-sm font-medium transition"
                >
                  <Compass className="w-4 h-4 text-indigo-400" aria-hidden="true" />
                  <span>Explore Campus Map</span>
                </Link>
              </div>

              <div aria-live="polite">
                {intakeFeedback ? (
                  <p className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-sm font-medium">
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
              className="rounded-2xl bg-[#111114] border border-white/10 p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BellRing className="w-4 h-4 text-indigo-400" aria-hidden="true" />
                  <h2 id="alerts-heading" className="text-xl font-bold text-white">
                    Proactive Alerts
                  </h2>
                  <span className="font-mono text-xs px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-zinc-200 tabular-nums">
                    {unreadAlerts.length}
                  </span>
                </div>
                {unreadAlerts.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleMarkNotificationsRead()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 text-xs font-medium transition"
                  >
                    <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mark read</span>
                  </button>
                ) : null}
              </div>

              <div aria-live="polite" className="space-y-3">
                {notifications.length === 0 ? (
                  <p className="text-sm text-zinc-400">No proactive alerts yet.</p>
                ) : (
                  notifications.slice(0, 3).map((notif) => (
                    <article
                      key={notif.id}
                      className={`rounded-xl border p-3.5 text-xs space-y-2 transition ${
                        notif.read
                          ? "bg-[#09090B] border-white/10 text-zinc-300"
                          : "bg-[#09090B] border-indigo-400/40 text-zinc-100"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-semibold text-white text-sm">{notif.title}</h3>
                        {!notif.read ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-[10px] font-semibold">
                            New
                          </span>
                        ) : null}
                      </div>
                      <p className="text-zinc-300 leading-relaxed">{notif.message}</p>
                      <Link
                        href={`/verify/${notif.related_item_id}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-400/30 font-semibold transition"
                      >
                        <span>Open Verification</span>
                        <ArrowRight className="w-3 h-3" aria-hidden="true" />
                      </Link>
                    </article>
                  ))
                )}
              </div>
            </section>

            <section
              aria-labelledby="hub-matches-heading"
              className="rounded-2xl bg-[#111114] border border-white/10 p-5 space-y-3"
            >
              <h2 id="hub-matches-heading" className="text-xl font-bold text-white">
                Top Autonomous Matches ({matches.length})
              </h2>
              {matches.length === 0 ? (
                <p className="text-sm text-zinc-400">No matches ranked yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {matches.slice(0, 3).map((m) => (
                    <article
                      key={m.id}
                      className="rounded-xl border border-white/10 bg-[#09090B] p-3.5 space-y-2 text-xs hover:border-indigo-400/40 transition"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-semibold text-white text-sm">
                          {m.lost_item.public_summary.title} ↔ {m.found_item.public_summary.title}
                        </h3>
                        <span className="font-mono px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-500/30 font-semibold tabular-nums">
                          {Math.round(m.overall_score * 100)}%
                        </span>
                      </div>
                      <p className="text-zinc-400">
                        {formatZoneName(m.lost_item.zone_id)} →{" "}
                        {formatZoneName(m.found_item.zone_id)}
                      </p>
                      <Link
                        href={`/verify/${m.found_item_id}`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold transition"
                      >
                        <span>Claim &amp; Verify</span>
                        <ArrowRight className="w-3 h-3" aria-hidden="true" />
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
              <h2 id="recent-board-heading" className="text-xl font-bold text-white">
                Recent Privacy-Shielded Cases ({items.length})
              </h2>
              <p className="text-sm text-zinc-400">
                Thumbnails are privacy-veiled and hidden micro-defects stay sealed server-side.
              </p>
            </div>
            <Link
              href="/explore"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-indigo-300 border border-white/10 text-sm font-medium transition"
            >
              <span>View All &amp; Campus Map</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          {loadingInitial ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="h-72 rounded-2xl bg-[#111114] border border-white/10 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <EvidenceCardGrid items={items.slice(0, 6)} />
          )}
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
            `WhatsApp Import: Filtered ${res.ignored_messages_count} noise messages, extracted ${res.extracted_items.length} reports, found ${res.instant_matches.length} instant matches.`,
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
