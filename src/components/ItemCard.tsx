"use client";

import Link from "next/link";
import { ArrowRight, Eye, Lock, ShieldAlert } from "lucide-react";
import { formatCategory, formatReportType, formatStatus, formatZoneName } from "@/lib/formatters";
import type { PublicItem } from "@/schemas/detective";

interface ItemCardProps {
  item: PublicItem;
}

/**
 * Reusable spoiler-free public item card showing the clear, recognizable product photo
 * with only selective PII & secret-clue masks applied, plus a clean bottom-left glass pill.
 */
export function ItemCard({ item }: ItemCardProps) {
  const isCritical = item.urgency.level === "CRITICAL";
  const isFound = item.report_type === "FOUND";
  const maskedCount =
    item.pii_redacted_count ||
    item.pii_bounding_boxes.length + (item.secret_detail_bounding_boxes?.length ?? 0);

  return (
    <article className="flex flex-col h-full rounded-2xl border border-white/10 bg-[#111114] p-4 hover:border-indigo-400/40 transition-colors duration-200 shadow-sm">
      {/* Single-line Top Meta Row */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/5 border border-white/10 text-xs font-medium text-zinc-100 whitespace-nowrap">
            <span
              className={`h-1.5 w-1.5 rounded-full ${isFound ? "bg-emerald-400" : "bg-indigo-400"}`}
              aria-hidden="true"
            />
            {formatReportType(item.report_type)}
          </span>

          {isCritical ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/30 text-[11px] font-medium text-rose-200 whitespace-nowrap">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
              Critical
            </span>
          ) : null}
        </div>

        <span className="text-xs font-medium text-zinc-300 truncate">
          {formatZoneName(item.zone_id)}
        </span>
      </div>

      {/* Clear Product Media Box (selective masks applied directly inside the image) */}
      <div className="relative aspect-[16/10] w-full rounded-xl overflow-hidden border border-white/10 bg-[#09090B] mb-3.5">
        {item.image_data_url ? (
          <img
            src={item.image_data_url}
            alt={`Clear product preview of ${item.public_summary.title} with sensitive details masked`}
            width={480}
            height={300}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-contain"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs font-medium text-zinc-400 bg-gradient-to-br from-indigo-950/30 via-[#09090B] to-zinc-950">
            Text-Only Report · No Photo Uploaded
          </div>
        )}

        <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-950/85 border border-white/15 text-[11px] font-medium text-zinc-100 whitespace-nowrap">
          <Eye className="w-3 h-3 text-indigo-300 shrink-0" aria-hidden="true" />
          <span>
            {maskedCount > 0
              ? `Product Visible · ${maskedCount} ${maskedCount === 1 ? "Detail" : "Details"} Masked`
              : "Product Visible · Clues Masked"}
          </span>
        </span>
      </div>

      {/* Card Body */}
      <div className="flex-1 space-y-2">
        <div>
          <h3 className="text-sm font-semibold text-white leading-snug">
            {item.public_summary.title}
          </h3>
          <p className="text-xs font-medium text-zinc-400 mt-0.5">
            {formatCategory(item.public_summary.category)} · {item.public_summary.primary_color}
            {item.public_summary.brand_hint ? ` · ${item.public_summary.brand_hint}` : ""}
          </p>
        </div>

        <p className="text-sm text-zinc-300 leading-relaxed">
          {item.public_summary.clean_description}
        </p>

        {isCritical ? (
          <p className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs font-medium text-rose-200">
            <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
            <span>Critical item · Fast-track verification</span>
          </p>
        ) : null}
      </div>

      {/* Pinned Card Footer */}
      <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400">
          <Lock className="w-3.5 h-3.5 text-indigo-400 shrink-0" aria-hidden="true" />
          <span>Micro-defects sealed</span>
        </span>

        {isFound && item.status !== "RECOVERED" ? (
          <Link
            href={`/verify/${item.id}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400 whitespace-nowrap"
          >
            <span>Claim &amp; Verify</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        ) : !isFound && item.status === "MATCHED" ? (
          <Link
            href="/matches"
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/35 text-indigo-200 text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400 whitespace-nowrap"
          >
            <span>View Match</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        ) : (
          <span className="text-xs font-medium text-zinc-300">{formatStatus(item.status)}</span>
        )}
      </div>
    </article>
  );
}
