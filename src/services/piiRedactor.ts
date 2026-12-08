import sharp from "sharp";
import type { PiiBoundingBox, PublicItem } from "@/schemas/detective";

export interface ClampedPixelBox {
  label: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface RedactImageResult {
  redactedBuffer: Buffer;
  redactedCount: number;
}

/**
 * Converts normalized `0..1000` Gemini Vision coordinates into safe clamped pixel rectangles
 * bounded within `[0, width]` x `[0, height]`.
 */
export function clampBoundingBox(
  box: PiiBoundingBox,
  imageWidth: number,
  imageHeight: number,
): ClampedPixelBox {
  const safeWidth = Math.max(1, Math.round(imageWidth));
  const safeHeight = Math.max(1, Math.round(imageHeight));

  const yminNorm = Math.max(0, Math.min(1000, Math.min(box.ymin, box.ymax)));
  const ymaxNorm = Math.max(0, Math.min(1000, Math.max(box.ymin, box.ymax)));
  const xminNorm = Math.max(0, Math.min(1000, Math.min(box.xmin, box.xmax)));
  const xmaxNorm = Math.max(0, Math.min(1000, Math.max(box.xmin, box.xmax)));

  const left = Math.max(0, Math.min(safeWidth - 1, Math.floor((xminNorm / 1000) * safeWidth)));
  const top = Math.max(0, Math.min(safeHeight - 1, Math.floor((yminNorm / 1000) * safeHeight)));
  const right = Math.max(left + 1, Math.min(safeWidth, Math.ceil((xmaxNorm / 1000) * safeWidth)));
  const bottom = Math.max(top + 1, Math.min(safeHeight, Math.ceil((ymaxNorm / 1000) * safeHeight)));

  return {
    label: box.label,
    left,
    top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

/**
 * Sanitizes and orders normalized `0..1000` PII bounding boxes so overlays never invert or overflow.
 */
export function sanitizeBoundingBoxes(boxes: PiiBoundingBox[]): PiiBoundingBox[] {
  return boxes
    .map((box) => {
      const ymin = Math.max(0, Math.min(1000, Math.min(box.ymin, box.ymax)));
      const ymax = Math.max(0, Math.min(1000, Math.max(box.ymin, box.ymax)));
      const xmin = Math.max(0, Math.min(1000, Math.min(box.xmin, box.xmax)));
      const xmax = Math.max(0, Math.min(1000, Math.max(box.xmin, box.xmax)));
      return {
        label: box.label.trim().slice(0, 60) || "PII",
        ymin,
        xmin,
        ymax,
        xmax,
      };
    })
    .filter((box) => box.ymax - box.ymin >= 5 && box.xmax - box.xmin >= 5);
}

/**
 * Redacts all detected PII bounding boxes on an uploaded image using `sharp` by compositing
 * opaque dark-slate frosted bars over every sensitive region, returning WebP output.
 */
export async function redactImagePii(
  imageBuffer: Buffer,
  boxes: PiiBoundingBox[],
): Promise<RedactImageResult> {
  const sanitized = sanitizeBoundingBoxes(boxes);
  if (sanitized.length === 0) {
    return {
      redactedBuffer: imageBuffer,
      redactedCount: 0,
    };
  }

  const metadata = await sharp(imageBuffer).metadata();
  const width = metadata.width ?? 800;
  const height = metadata.height ?? 600;

  const overlays = await Promise.all(
    sanitized.map(async (box) => {
      const rect = clampBoundingBox(box, width, height);
      const safeLabel = box.label.replace(/[<>&"']/g, "");
      const svgBar = `<svg width="${rect.width}" height="${rect.height}" xmlns="http://www.w3.org/2000/svg">
        <rect width="${rect.width}" height="${rect.height}" rx="6" fill="#0f172a" fill-opacity="0.95" stroke="#38bdf8" stroke-width="2"/>
        <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#e2e8f0" font-family="sans-serif" font-size="${Math.max(11, Math.min(16, Math.floor(rect.height * 0.35)))}" font-weight="700">REDACTED: ${safeLabel}</text>
      </svg>`;
      return {
        input: Buffer.from(svgBar),
        left: rect.left,
        top: rect.top,
      };
    }),
  );

  const redactedBuffer = await sharp(imageBuffer)
    .composite(overlays)
    .webp({ quality: 82 })
    .toBuffer();

  return {
    redactedBuffer,
    redactedCount: overlays.length,
  };
}

/**
 * Projects any internal item record onto a strictly spoiler-free `PublicItem` view,
 * guaranteeing hidden micro-defects, OCR identity strings, and vector embeddings are never exposed.
 */
export function stripPrivateEvidence(item: PublicItem): PublicItem {
  return {
    id: item.id,
    report_type: item.report_type,
    status: item.status,
    zone_id: item.zone_id,
    event_timestamp: item.event_timestamp,
    created_at: item.created_at,
    reporter_uid: item.reporter_uid,
    public_summary: { ...item.public_summary },
    pii_bounding_boxes: sanitizeBoundingBoxes(item.pii_bounding_boxes),
    pii_redacted_count: item.pii_redacted_count,
    urgency: {
      level: item.urgency.level,
      reason: item.urgency.reason,
      panic_checklist: [...item.urgency.panic_checklist],
    },
    image_data_url: item.image_data_url,
    has_identity_signal: item.has_identity_signal,
  };
}
