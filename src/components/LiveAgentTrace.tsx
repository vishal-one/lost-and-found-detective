"use client";

import { useEffect } from "react";
import { Activity, Clock, RefreshCw, X } from "lucide-react";
import { formatAgentName, formatStatus, formatTraceAction } from "@/lib/formatters";
import type { AgentTraceEvent } from "@/schemas/detective";

interface LiveAgentTraceProps {
  open: boolean;
  traces: AgentTraceEvent[];
  loading?: boolean;
  onClose: () => void;
  onRefresh: () => void;
}

const AGENT_PIPELINE_ORDER = [
  "ForensicIntakeAgent",
  "SpatioTemporalMatcherAgent",
  "TriageNotifierAgent",
  "BlindVerifierAgent",
  "RecoveryCoordinatorAgent",
] as const;

/**
 * Global toggleable Live Agent Brain Drawer displaying timestamped multi-agent execution traces,
 * tabular JetBrains Mono latency metrics, and redacted PII summaries via `aria-live="polite"`.
 */
export function LiveAgentTrace({
  open,
  traces,
  loading = false,
  onClose,
  onRefresh,
}: LiveAgentTraceProps) {
  useEffect(() => {
    if (!open) return;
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

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="no-print fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px]"
      />
      <aside
        id="agent-brain-drawer"
        role="dialog"
        aria-modal="false"
        aria-label="Live Agent Brain Trace Drawer"
        className="no-print fixed inset-y-0 right-0 z-50 w-full max-w-md bg-[#111114] border-l border-white/10 shadow-2xl flex flex-col overscroll-contain"
      >
        <div className="h-16 px-5 border-b border-white/10 flex items-center justify-between gap-2 bg-[#09090B]">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400"
              aria-hidden="true"
            />
            <Activity className="w-4 h-4 text-indigo-400" aria-hidden="true" />
            <h2 className="text-sm font-bold text-white">Agent Brain</h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh agent traces"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 text-xs font-medium transition focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Agent Brain drawer"
              className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 transition focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="px-5 py-3 bg-[#111114] border-b border-white/10 flex flex-wrap gap-1.5">
          {AGENT_PIPELINE_ORDER.map((name) => (
            <span
              key={name}
              className="px-2 py-0.5 rounded-md bg-white/5 text-zinc-300 border border-white/10 text-[11px] font-medium"
            >
              {formatAgentName(name)}
            </span>
          ))}
        </div>

        <div aria-live="polite" className="flex-1 overflow-y-auto p-5 space-y-3">
          {traces.length === 0 ? (
            <p className="text-sm text-zinc-300">
              No traces recorded yet. Submit a report or start blind verification to inspect live
              agent execution.
            </p>
          ) : (
            traces.map((trace) => (
              <article
                key={trace.id}
                className="rounded-xl border border-white/10 bg-[#09090B] p-3.5 space-y-2 text-xs transition hover:border-indigo-400/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-indigo-300">
                    {formatAgentName(trace.agent_name)}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                      trace.status === "FLAGGED"
                        ? "bg-rose-500/15 text-rose-200 border-rose-500/30"
                        : trace.status === "ERROR"
                          ? "bg-rose-500/20 text-rose-200 border-rose-500/40"
                          : "bg-emerald-500/15 text-emerald-200 border-emerald-500/30"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        trace.status === "FLAGGED" || trace.status === "ERROR"
                          ? "bg-rose-400"
                          : "bg-emerald-400"
                      }`}
                      aria-hidden="true"
                    />
                    {formatStatus(trace.status)}
                  </span>
                </div>

                <p className="text-[11px] font-semibold text-zinc-300">
                  {formatTraceAction(trace.action)}
                </p>
                <p className="text-zinc-200 leading-relaxed">{trace.summary}</p>

                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 pt-1 border-t border-white/5">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    {trace.duration_ms} ms
                  </span>
                  <span>{trace.correlation_id}</span>
                </div>
              </article>
            ))
          )}
        </div>
      </aside>
    </>
  );
}
