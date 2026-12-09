"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BrainCircuit,
  CheckCircle2,
  MapPin,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { formatRelativeTime } from "@/lib/formatters";

type MatchStatus = "PENDING" | "VERIFIED" | "RECOVERED";
type FilterTab = "ALL" | "HIGH_80" | "VERIFIED" | "RECOVERED";

interface EnrichedMatchItem {
  id: string;
  title: string;
  category: string;
  formatted_category: string;
  primary_color: string;
  zone_id: string;
  formatted_zone: string;
  clean_description: string;
  public_redacted_image_url: string | null;
  event_timestamp: string;
  reported_by_name: string;
  reporter_role: string;
  pickup_checkpoint?: string;
}

interface EnrichedMatch {
  id: string;
  total_score: number;
  status: MatchStatus;
  reasoning: string;
  breakdown: {
    visual: number;
    semantic: number;
    spatial: number;
    temporal: number;
  };
  created_at: string;
  lost_item: EnrichedMatchItem;
  found_item: EnrichedMatchItem & { pickup_checkpoint: string };
  verification_id: string | null;
  recovery_ticket: {
    id: string;
    status: string;
    otp_code: string;
    qr_data_url: string | null;
    handoff_zone_id: string;
    formatted_handoff_zone: string;
    scheduled_slot: string;
  } | null;
}

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: "ALL", label: "All Matches" },
  { id: "HIGH_80", label: "High Confidence 80%+" },
  { id: "VERIFIED", label: "Verified & Ready for Pickup" },
  { id: "RECOVERED", label: "Recovered" },
];

function getScoreBadgeClasses(score: number): string {
  if (score >= 85) {
    return "border-emerald-400/50 bg-emerald-500/15 text-emerald-200";
  }
  if (score >= 70) {
    return "border-indigo-400/50 bg-indigo-500/15 text-indigo-200";
  }
  return "border-amber-400/50 bg-amber-500/15 text-amber-200";
}

function getBarFillClasses(score: number): string {
  if (score >= 85) return "bg-emerald-400";
  if (score >= 70) return "bg-indigo-400";
  return "bg-amber-400";
}

/**
 * TraceBack AI Detective Matches Board (`/matches`).
 * Displays autonomous Lost <-> Found pairs ranked by multi-factor score with
 * side-by-side redacted previews, reporter attribution, 4-factor breakdown, and action links.
 */
export default function MatchesBoardPage() {
  const [matches, setMatches] = useState<EnrichedMatch[]>([]);
  const [activeFilter, setActiveFilter] = useState<FilterTab>("ALL");
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const loadMatches = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setErrorMsg("");
    try {
      const res = await fetch("/api/matches");
      if (!res.ok) {
        throw new Error("Could not load AI Detective matches.");
      }
      const data = await res.json();
      setMatches((data.matches ?? []) as EnrichedMatch[]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to fetch AI matches.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadMatches(false);
  }, [loadMatches]);

  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      if (activeFilter === "HIGH_80") return m.total_score >= 80;
      if (activeFilter === "VERIFIED") return m.status === "VERIFIED";
      if (activeFilter === "RECOVERED") return m.status === "RECOVERED";
      return true;
    });
  }, [activeFilter, matches]);

  const counts = useMemo(() => {
    return {
      ALL: matches.length,
      HIGH_80: matches.filter((m) => m.total_score >= 80).length,
      VERIFIED: matches.filter((m) => m.status === "VERIFIED").length,
      RECOVERED: matches.filter((m) => m.status === "RECOVERED").length,
    };
  }, [matches]);

  function handleOpenAgentBrain() {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("traceback:open-agent-brain"));
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Page Header & Summary Strip */}
        <section
          aria-labelledby="matches-heading"
          className="rounded-2xl bg-[#111114] border border-white/10 p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Autonomous Lost &harr; Found Correlation
              </p>
              <h1 id="matches-heading" className="text-2xl sm:text-3xl font-bold text-white">
                AI Detective Matches
              </h1>
              <p className="text-sm text-zinc-300 max-w-2xl">
                Autonomous Lost &harr; Found pairs ranked by visual similarity, campus drift, and
                timeline compatibility.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void loadMatches(true)}
              disabled={refreshing}
              className="self-start inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#09090B] hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-100 transition focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:opacity-60 shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-indigo-300 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter matches">
              {FILTER_TABS.map((tab) => {
                const selected = activeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setActiveFilter(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                      selected
                        ? "bg-indigo-600 border-indigo-500 text-white"
                        : "bg-[#09090B] border-white/10 text-zinc-300 hover:text-white hover:border-white/20"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`font-mono text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${
                        selected ? "bg-white/20 text-white" : "bg-white/5 text-zinc-400"
                      }`}
                    >
                      {counts[tab.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            <p
              aria-live="polite"
              className="text-xs font-medium text-zinc-400 font-mono tabular-nums"
            >
              Showing {filteredMatches.length} of {matches.length} pair
              {matches.length === 1 ? "" : "s"}
            </p>
          </div>
        </section>

        {errorMsg ? (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-4 text-sm text-rose-200"
          >
            {errorMsg}
          </div>
        ) : null}

        {/* Side-by-Side Match Pair Cards */}
        <section aria-labelledby="matches-list-heading" className="space-y-4">
          <h2 id="matches-list-heading" className="sr-only">
            Ranked Lost and Found Match Pairs
          </h2>

          {loading ? (
            <div className="space-y-4">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="h-72 rounded-2xl bg-[#111114] border border-white/10 animate-pulse"
                />
              ))}
            </div>
          ) : filteredMatches.length === 0 ? (
            <div className="rounded-2xl bg-[#111114] border border-white/10 p-10 text-center space-y-3">
              <p className="text-sm text-zinc-300">
                No AI matches currently fit the selected filter.
              </p>
              <Link
                href="/"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <span>Submit a Lost or Found Report</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <div className="space-y-5">
              {filteredMatches.map((match) => {
                const factorRows = [
                  { label: "Visual", value: match.breakdown.visual },
                  { label: "Semantic", value: match.breakdown.semantic },
                  { label: "Campus Drift", value: match.breakdown.spatial },
                  { label: "Timeline", value: match.breakdown.temporal },
                ];

                return (
                  <article
                    key={match.id}
                    className="rounded-2xl bg-[#111114] border border-white/10 hover:border-indigo-400/35 transition-colors overflow-hidden shadow-sm"
                  >
                    <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/10">
                      {/* LEFT PANEL: LOST ITEM */}
                      <div className="lg:col-span-4 p-5 flex flex-col justify-between gap-3.5">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-400/30 text-indigo-200 font-medium">
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-indigo-400"
                                aria-hidden="true"
                              />
                              Lost
                            </span>
                            <span className="text-zinc-400 truncate">
                              {match.lost_item.formatted_zone} &middot;{" "}
                              {formatRelativeTime(match.lost_item.event_timestamp)}
                            </span>
                          </div>

                          <div className="aspect-[16/10] w-full rounded-xl overflow-hidden border border-white/10 bg-[#09090B]">
                            {match.lost_item.public_redacted_image_url ? (
                                <img
                                  src={match.lost_item.public_redacted_image_url}
                                  alt={`Public preview for lost item ${match.lost_item.title}`}
                                  width={480}
                                  height={300}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover object-center"
                                />
                            ) : (
                              <div className="w-full h-full flex flex-col items-center justify-center px-4 text-center bg-gradient-to-br from-indigo-950/30 via-[#09090B] to-zinc-950">
                                <span className="text-xs font-semibold text-indigo-200">
                                  {match.lost_item.formatted_category} &middot;{" "}
                                  {match.lost_item.primary_color}
                                </span>
                                <span className="text-[11px] text-zinc-400 mt-1">
                                  Text-Only Lost Report
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="space-y-1">
                            <h3 className="text-sm font-semibold text-white leading-snug">
                              {match.lost_item.title}
                            </h3>
                            <p className="text-xs text-zinc-300 leading-relaxed line-clamp-2">
                              {match.lost_item.clean_description}
                            </p>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-white/10 flex items-center gap-1.5 text-xs text-zinc-300">
                          <User
                            className="w-3.5 h-3.5 text-indigo-300 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            Lost by:{" "}
                            <strong className="font-semibold text-white">
                              {match.lost_item.reported_by_name}
                            </strong>
                          </span>
                        </div>
                      </div>

                      {/* CENTER CONNECTOR: MATCH PROBABILITY CORE */}
                      <div className="lg:col-span-4 p-5 bg-[#09090B]/60 flex flex-col justify-between gap-4">
                        <div className="flex flex-col items-center text-center gap-2">
                          <span
                            className={`inline-flex items-center px-4 py-1.5 rounded-full border-2 font-mono text-base font-bold tabular-nums ${getScoreBadgeClasses(match.total_score)}`}
                          >
                            {match.total_score}% Match
                          </span>
                          <p className="text-xs text-zinc-300 leading-relaxed max-w-sm">
                            {match.reasoning}
                          </p>
                        </div>

                        <div className="space-y-2.5">
                          {factorRows.map((factor) => (
                            <div key={factor.label} className="space-y-1">
                              <div className="flex items-center justify-between text-[11px] font-medium">
                                <span className="text-zinc-300">{factor.label}</span>
                                <span className="font-mono tabular-nums text-zinc-100">
                                  {factor.value}%
                                </span>
                              </div>
                              <div
                                role="progressbar"
                                aria-label={`${factor.label} match score`}
                                aria-valuenow={factor.value}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden"
                              >
                                <div
                                  style={{ width: `${factor.value}%` }}
                                  className={`h-full rounded-full ${getBarFillClasses(factor.value)}`}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* RIGHT PANEL: FOUND ITEM */}
                      <div className="lg:col-span-4 p-5 flex flex-col justify-between gap-3.5">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 font-medium">
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                                aria-hidden="true"
                              />
                              Found
                            </span>
                            <span className="text-zinc-400 truncate">
                              {match.found_item.formatted_zone} &middot;{" "}
                              {formatRelativeTime(match.found_item.event_timestamp)}
                            </span>
                          </div>

                          <div className="aspect-[16/10] w-full rounded-xl overflow-hidden border border-white/10 bg-[#09090B]">
                            {match.found_item.public_redacted_image_url ? (
                              <img
                                src={match.found_item.public_redacted_image_url}
                                alt={`Public preview for found item ${match.found_item.title} with clues masked`}
                                width={480}
                                height={300}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover object-center"
                              />
                            ) : (
                              <div className="w-full h-full flex flex-col items-center justify-center px-4 text-center bg-gradient-to-br from-emerald-950/30 via-[#09090B] to-zinc-950">
                                <span className="text-xs font-semibold text-emerald-200">
                                  {match.found_item.formatted_category} &middot;{" "}
                                  {match.found_item.primary_color}
                                </span>
                                <span className="text-[11px] text-zinc-400 mt-1">
                                  Text-Only Found Intake
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="space-y-1">
                            <h3 className="text-sm font-semibold text-white leading-snug">
                              {match.found_item.title}
                            </h3>
                            <p className="text-xs text-zinc-300 leading-relaxed line-clamp-2">
                              {match.found_item.clean_description}
                            </p>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-white/10 space-y-1 text-xs text-zinc-300">
                          <p className="flex items-center gap-1.5">
                            <User
                              className="w-3.5 h-3.5 text-emerald-300 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              Found by:{" "}
                              <strong className="font-semibold text-white">
                                {match.found_item.reported_by_name}
                              </strong>
                            </span>
                          </p>
                          <p className="flex items-center gap-1.5">
                            <MapPin
                              className="w-3.5 h-3.5 text-indigo-300 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              Currently at:{" "}
                              <strong className="font-semibold text-zinc-100">
                                {match.found_item.pickup_checkpoint}
                              </strong>
                            </span>
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* BOTTOM ACTION BAR */}
                    <div className="px-5 py-3.5 bg-[#09090B] border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                      {match.status === "PENDING" ? (
                        <>
                          <div className="text-xs text-zinc-300">
                            Ready for blind ownership verification. Answer micro-defect questions to
                            unlock pickup.
                          </div>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              type="button"
                              onClick={handleOpenAgentBrain}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                            >
                              <BrainCircuit
                                className="w-3.5 h-3.5 text-indigo-300"
                                aria-hidden="true"
                              />
                              <span>View in Agent Brain</span>
                            </button>
                            <Link
                              href={`/verify/${match.found_item.id}?lost_item_id=${encodeURIComponent(match.lost_item.id)}`}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                            >
                              <span>Claim &amp; Verify Ownership</span>
                              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </Link>
                          </div>
                        </>
                      ) : match.status === "VERIFIED" ? (
                        <>
                          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
                            <ShieldCheck
                              className="w-4 h-4 text-emerald-400 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              Ownership Verified &mdash; Ready for Pickup at{" "}
                              {match.recovery_ticket?.formatted_handoff_zone ??
                                match.found_item.pickup_checkpoint}
                            </span>
                          </div>
                          <Link
                            href={`/verify/${match.found_item.id}?lost_item_id=${encodeURIComponent(match.lost_item.id)}`}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
                          >
                            <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>View Pickup QR &amp; OTP &rarr;</span>
                          </Link>
                        </>
                      ) : (
                        <>
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-xs font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Recovered &amp; Closed &#10003;</span>
                          </span>
                          <span className="text-xs text-zinc-400">
                            Returned safely via{" "}
                            {match.recovery_ticket?.formatted_handoff_zone ??
                              match.found_item.pickup_checkpoint}
                          </span>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
