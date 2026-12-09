"use client";

import { useEffect } from "react";
import { AlertTriangle, Download, Printer, ShieldAlert, X } from "lucide-react";
import { formatZoneName } from "@/lib/formatters";
import { getCampusZoneById } from "@/services/campusGraph";
import type { CctvRequestSlip, PublicItem } from "@/schemas/detective";

interface PanicModeDrawerProps {
  open: boolean;
  item: PublicItem | null;
  cctvSlip: CctvRequestSlip | null;
  onClose: () => void;
}

/**
 * Automatic Emergency Drawer sliding open whenever a CRITICAL item (wallet/phone/ID/laptop/keys)
 * is reported LOST, providing tailored panic actions and a printable/downloadable CCTV Request Slip.
 */
export function PanicModeDrawer({ open, item, cctvSlip, onClose }: PanicModeDrawerProps) {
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

  if (!open || !item) {
    return null;
  }

  const displayZone = cctvSlip
    ? getCampusZoneById(cctvSlip.building_zone)
      ? formatZoneName(cctvSlip.building_zone)
      : cctvSlip.building_zone
    : "";

  function handleDownloadSlip() {
    if (!cctvSlip) return;
    const text = [
      "=== TRACEBACK CAMPUS CCTV REQUEST SLIP ===",
      `Reference Code: ${cctvSlip.reference_code}`,
      `Building / Zone: ${displayZone}`,
      `Lost Window Start: ${cctvSlip.lost_window_start}`,
      `Lost Window End: ${cctvSlip.lost_window_end}`,
      `Item Summary: ${cctvSlip.item_summary}`,
      `Generated At: ${cctvSlip.created_at}`,
      "==========================================",
    ].join("\n");

    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${cctvSlip.reference_code}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="panic-drawer-heading"
      className="fixed bottom-4 right-4 z-50 w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-[#111114] border border-rose-500/50 shadow-2xl p-5 space-y-4 overscroll-contain"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className="p-2 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-300"
            aria-hidden="true"
          >
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-rose-300">
              Critical Urgency · Fast-Track Recovery
            </p>
            <h2 id="panic-drawer-heading" className="text-base font-bold text-white">
              Immediate Protocol: {item.public_summary.title}
            </h2>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close emergency drawer"
          className="no-print p-2 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 focus-visible:ring-2 focus-visible:ring-indigo-400"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 space-y-2 text-xs text-rose-100">
        <p className="font-semibold flex items-center gap-1.5 text-rose-200">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          Tailored Action Checklist ({item.urgency.reason})
        </p>
        <ul className="list-disc pl-4 space-y-1 text-zinc-200">
          {item.urgency.panic_checklist.map((step, idx) => (
            <li key={idx}>{step}</li>
          ))}
        </ul>
      </div>

      {cctvSlip ? (
        <div className="rounded-xl bg-[#09090B] border border-white/10 p-4 space-y-2.5 text-xs text-zinc-100">
          <p className="font-semibold text-indigo-300">
            Pre-Filled CCTV Request Slip (
            <span className="font-mono">{cctvSlip.reference_code}</span>)
          </p>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <dt className="text-zinc-400">Zone</dt>
              <dd className="font-medium text-white">{displayZone}</dd>
            </div>
            <div>
              <dt className="text-zinc-400">Item</dt>
              <dd className="font-medium text-white">{cctvSlip.item_summary}</dd>
            </div>
            <div>
              <dt className="text-zinc-400">Window Start</dt>
              <dd className="font-mono text-[11px] text-zinc-200">
                {new Date(cctvSlip.lost_window_start).toLocaleString()}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-400">Window End</dt>
              <dd className="font-mono text-[11px] text-zinc-200">
                {new Date(cctvSlip.lost_window_end).toLocaleString()}
              </dd>
            </div>
          </dl>

          <div className="no-print flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={handleDownloadSlip}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download CCTV Slip</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-100 border border-white/10 font-medium transition focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Print Slip</span>
            </button>
          </div>
        </div>
      ) : null}
    </aside>
  );
}
