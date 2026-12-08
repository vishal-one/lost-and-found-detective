"use client";

import { AlertTriangle, Download, Printer, ShieldAlert, X } from "lucide-react";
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
  if (!open || !item) {
    return null;
  }

  function handleDownloadSlip() {
    if (!cctvSlip) return;
    const text = [
      "=== CAMPUS SECURITY CCTV REQUEST SLIP ===",
      `Reference Code: ${cctvSlip.reference_code}`,
      `Building / Zone: ${cctvSlip.building_zone}`,
      `Lost Window Start: ${cctvSlip.lost_window_start}`,
      `Lost Window End: ${cctvSlip.lost_window_end}`,
      `Item Summary: ${cctvSlip.item_summary}`,
      `Generated At: ${cctvSlip.created_at}`,
      "=========================================",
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
      className="fixed bottom-4 right-4 z-50 w-[calc(100%-2rem)] max-w-lg rounded-xl bg-slate-900 border-2 border-rose-500 shadow-2xl p-5 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-lg bg-rose-700 text-white" aria-hidden="true">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-rose-300">
              CRITICAL URGENCY • PANIC MODE
            </p>
            <h2 id="panic-drawer-heading" className="text-base font-bold text-white">
              Immediate Recovery Protocol: {item.public_summary.title}
            </h2>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close Panic Mode drawer"
          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="rounded-lg bg-rose-950/70 border border-rose-700 p-3.5 space-y-2 text-xs text-rose-100">
        <p className="font-bold flex items-center gap-1.5 text-rose-200">
          <AlertTriangle className="w-4 h-4" aria-hidden="true" />
          Tailored Action Checklist ({item.urgency.reason})
        </p>
        <ul className="list-disc pl-4 space-y-1">
          {item.urgency.panic_checklist.map((step, idx) => (
            <li key={idx}>{step}</li>
          ))}
        </ul>
      </div>

      {cctvSlip ? (
        <div className="rounded-lg bg-slate-950 border border-slate-700 p-3.5 space-y-2 text-xs text-slate-100">
          <p className="font-bold text-amber-300">
            Pre-Filled Campus CCTV Request Slip ({cctvSlip.reference_code})
          </p>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            <div>
              <dt className="text-slate-400">Zone</dt>
              <dd className="font-semibold">{cctvSlip.building_zone}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Item</dt>
              <dd className="font-semibold">{cctvSlip.item_summary}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Window Start</dt>
              <dd className="font-mono text-[11px]">
                {new Date(cctvSlip.lost_window_start).toLocaleString()}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Window End</dt>
              <dd className="font-mono text-[11px]">
                {new Date(cctvSlip.lost_window_end).toLocaleString()}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={handleDownloadSlip}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download CCTV Slip</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-600 font-semibold focus-visible:ring-2 focus-visible:ring-amber-400"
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
