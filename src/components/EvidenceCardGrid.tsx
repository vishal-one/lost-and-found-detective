"use client";

import Link from "next/link";
import { AlertTriangle, EyeOff, Lock, ShieldCheck } from "lucide-react";
import type { PublicItem } from "@/schemas/detective";

interface EvidenceCardGridProps {
  items: PublicItem[];
  blurThumbnails?: boolean;
}

/**
 * Spoiler-free card grid rendering sanitized public item summaries, blurred thumbnails,
 * PII redaction badges, and native `<Link>` actions into the Detective Verification Room.
 */
export function EvidenceCardGrid({ items, blurThumbnails = true }: EvidenceCardGridProps) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-slate-300 py-8 text-center">
        No public items match the current search or filters.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {items.map((item) => {
        const isCritical = item.urgency.level === "CRITICAL";
        return (
          <article
            key={item.id}
            className="rounded-xl border border-slate-700 bg-slate-900 p-4 flex flex-col justify-between gap-3 shadow-sm"
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded text-xs font-bold ${
                      item.report_type === "FOUND"
                        ? "bg-emerald-900 text-emerald-100 border border-emerald-700"
                        : "bg-amber-900 text-amber-100 border border-amber-700"
                    }`}
                  >
                    {item.report_type}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-xs font-bold ${
                      isCritical
                        ? "bg-rose-800 text-white border border-rose-600"
                        : "bg-slate-800 text-slate-100 border border-slate-600"
                    }`}
                  >
                    {item.urgency.level}
                  </span>
                  <span className="px-2 py-0.5 rounded text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700">
                    {item.status}
                  </span>
                </div>

                <span className="text-xs font-semibold text-amber-300">
                  {item.public_summary.zone_normalized}
                </span>
              </div>

              {item.image_data_url ? (
                <div className="relative rounded-lg overflow-hidden border border-slate-700 bg-slate-950">
                  <img
                    src={item.image_data_url}
                    alt={`Spoiler-free preview of ${item.public_summary.title}`}
                    className={`w-full h-36 object-contain transition ${
                      blurThumbnails ? "blur-sm hover:blur-none" : ""
                    }`}
                  />
                  {item.pii_bounding_boxes.map((box, idx) => (
                    <div
                      key={`${item.id}-pii-${idx}`}
                      aria-label={`Redacted PII region: ${box.label}`}
                      style={{
                        top: `${box.ymin / 10}%`,
                        left: `${box.xmin / 10}%`,
                        height: `${Math.max(8, (box.ymax - box.ymin) / 10)}%`,
                        width: `${Math.max(12, (box.xmax - box.xmin) / 10)}%`,
                      }}
                      className="absolute bg-slate-950/95 border border-amber-400 rounded flex items-center justify-center text-[10px] font-bold text-amber-200 px-1 text-center"
                    >
                      <EyeOff className="w-3 h-3 mr-1 shrink-0" aria-hidden="true" />
                      <span className="truncate">{box.label}</span>
                    </div>
                  ))}
                  {blurThumbnails ? (
                    <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded bg-slate-950/90 border border-slate-700 text-[10px] font-semibold text-slate-200">
                      Spoiler-Blurred
                    </span>
                  ) : null}
                </div>
              ) : null}

              <div>
                <h3 className="text-base font-bold text-white">{item.public_summary.title}</h3>
                <p className="text-xs font-semibold text-slate-300 mt-0.5">
                  {item.public_summary.category} • {item.public_summary.primary_color}
                  {item.public_summary.brand_hint ? ` • ${item.public_summary.brand_hint}` : ""}
                </p>
                <p className="text-sm text-slate-200 mt-2">
                  {item.public_summary.clean_description}
                </p>
              </div>

              {isCritical && item.urgency.panic_checklist.length > 0 ? (
                <div className="p-2.5 rounded-lg bg-rose-950/70 border border-rose-800 text-xs text-rose-100">
                  <p className="font-bold flex items-center gap-1 text-rose-200">
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    Urgent Guidance
                  </p>
                  <p className="mt-0.5">{item.urgency.panic_checklist[0]}</p>
                </div>
              ) : null}
            </div>

            <div className="pt-2.5 border-t border-slate-800 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                <Lock className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
                {item.pii_redacted_count > 0
                  ? `${item.pii_redacted_count} PII field(s) masked`
                  : "Defects sealed"}
              </span>

              {item.report_type === "FOUND" && item.status !== "RECOVERED" ? (
                <Link
                  href={`/verify/${item.id}`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Claim &amp; Verify</span>
                </Link>
              ) : (
                <span className="text-xs font-semibold text-slate-300">{item.status}</span>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
