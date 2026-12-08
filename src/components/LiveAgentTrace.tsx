"use client";

import { Activity, Clock, RefreshCw, X } from "lucide-react";
import type { AgentTraceEvent } from "@/schemas/detective";

interface LiveAgentTraceProps {
  open: boolean;
  traces: AgentTraceEvent[];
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
 * latency in milliseconds, status flags, and redacted PII summaries via `aria-live="polite"`.
 */
export function LiveAgentTrace({ open, traces, onClose, onRefresh }: LiveAgentTraceProps) {
  if (!open) {
    return null;
  }

  return (
    <aside
      id="agent-brain-drawer"
      aria-label="Live Agent Brain Trace Drawer"
      className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-slate-900 border-l border-slate-700 shadow-2xl flex flex-col"
    >
      <div className="p-4 border-b border-slate-700 flex items-center justify-between gap-2 bg-slate-950">
        <div className="flex items-center gap-2">
          <Activity className="w-5 h-5 text-amber-300" aria-hidden="true" />
          <h2 className="text-base font-bold text-white">Live Agent Brain</h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh agent traces"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 text-xs font-semibold focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Live Agent Brain drawer"
            className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex flex-wrap gap-1.5">
        {AGENT_PIPELINE_ORDER.map((name) => (
          <span
            key={name}
            className="px-2 py-0.5 rounded bg-slate-800 text-amber-200 border border-slate-700 text-[11px] font-semibold"
          >
            {name.replace("Agent", "")}
          </span>
        ))}
      </div>

      <div aria-live="polite" className="flex-1 overflow-y-auto p-4 space-y-3">
        {traces.length === 0 ? (
          <p className="text-sm text-slate-300">
            No traces recorded yet. Submit an item or start blind verification to watch agents
            collaborate in real time.
          </p>
        ) : (
          traces.map((trace) => (
            <article
              key={trace.id}
              className="rounded-lg border border-slate-700 bg-slate-950 p-3 space-y-1.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-300">{trace.agent_name}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    trace.status === "FLAGGED"
                      ? "bg-amber-900 text-amber-100 border border-amber-600"
                      : trace.status === "ERROR"
                        ? "bg-rose-900 text-rose-100 border border-rose-600"
                        : "bg-emerald-900 text-emerald-100 border border-emerald-600"
                  }`}
                >
                  {trace.status}
                </span>
              </div>

              <p className="font-mono text-[11px] text-slate-300">{trace.action}</p>
              <p className="text-slate-100 leading-relaxed">{trace.summary}</p>

              <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                <span className="inline-flex items-center gap-1">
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
  );
}
