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
  piiCount: number;
  secretCount: number;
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
 * Sanitizes and orders normalized `0..1000` bounding boxes so overlays never invert or overflow.
 * Automatically scales `0..1` unit-normalized coordinates up to `0..1000` when detected.
 */
export function sanitizeBoundingBoxes(boxes: PiiBoundingBox[]): PiiBoundingBox[] {
  return boxes
    .map((box) => {
      const rawMax = Math.max(
        Math.abs(box.ymin),
        Math.abs(box.xmin),
        Math.abs(box.ymax),
        Math.abs(box.xmax),
      );
      const scale = rawMax > 0 && rawMax <= 1.05 ? 1000 : 1;

      const yminVal = box.ymin * scale;
      const ymaxVal = box.ymax * scale;
      const xminVal = box.xmin * scale;
      const xmaxVal = box.xmax * scale;

      const ymin = Math.max(0, Math.min(1000, Math.min(yminVal, ymaxVal)));
      const ymax = Math.max(0, Math.min(1000, Math.max(yminVal, ymaxVal)));
      const xmin = Math.max(0, Math.min(1000, Math.min(xminVal, xmaxVal)));
      const xmax = Math.max(0, Math.min(1000, Math.max(xminVal, xmaxVal)));
      return {
        label: box.label.trim().slice(0, 60) || "Masked Detail",
        ymin,
        xmin,
        ymax,
        xmax,
      };
    })
    .filter((box) => box.ymax - box.ymin >= 2 && box.xmax - box.xmin >= 2);
}

/**
 * Selectively masks ONLY `piiBoxes` (sensitive identity/financial regions) and `secretDetailBoxes`
 * (distinctive verification clues like stickers, scratches, or tags) by extracting each region,
 * heavily blurring it, and applying a dark frosted-glass shield via `sharp`, leaving the rest
 * of the product completely sharp and recognizable in WebP output.
 */
export async function redactImagePii(
  imageBuffer: Buffer,
  piiBoxes: PiiBoundingBox[],
  secretDetailBoxes: PiiBoundingBox[] = [],
): Promise<RedactImageResult> {
  const sanitizedPii = sanitizeBoundingBoxes(piiBoxes);
  const sanitizedSecrets = sanitizeBoundingBoxes(secretDetailBoxes);
  const totalBoxes = sanitizedPii.length + sanitizedSecrets.length;

  if (totalBoxes === 0) {
    return {
      redactedBuffer: imageBuffer,
      redactedCount: 0,
      piiCount: 0,
      secretCount: 0,
    };
  }

  // Pre-normalize EXIF orientation so pixel coordinates align cleanly on rotated phone photos
  const { data: orientedBuffer, info } = await sharp(imageBuffer)
    .rotate()
    .png()
    .toBuffer({ resolveWithObject: true });

  const width = info.width || 800;
  const height = info.height || 600;

  const buildOverlay = async (
    box: PiiBoundingBox,
    kind: "PII" | "CLUE",
  ): Promise<{ input: Buffer; left: number; top: number }> => {
    const rect = clampBoundingBox(box, width, height);
    const safeLabel =
      kind === "PII" ? `REDACTED: ${box.label.replace(/[<>&"']/g, "")}` : "MASKED CLUE";
    const strokeColor = kind === "PII" ? "#38bdf8" : "#818cf8";
    const tintColor = kind === "PII" ? "#09090b" : "#1e1b4b";
    const showText = rect.width >= 76 && rect.height >= 22;
    const fontSize = Math.max(9, Math.min(13, Math.floor(rect.height * 0.28)));

    const blurSigma = Math.max(8, Math.min(26, Math.round(Math.min(rect.width, rect.height) * 0.28)));
    const croppedPatch = await sharp(orientedBuffer)
      .extract({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      })
      .blur(blurSigma)
      .toBuffer();

    const frostedSvg = `<svg width="${rect.width}" height="${rect.height}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0.5" y="0.5" width="${Math.max(1, rect.width - 1)}" height="${Math.max(1, rect.height - 1)}" rx="6" fill="${tintColor}" fill-opacity="0.72" stroke="${strokeColor}" stroke-width="2"/>
      ${
        showText
          ? `<text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#f4f4f5" font-family="sans-serif" font-size="${fontSize}" font-weight="700">${safeLabel}</text>`
          : ""
      }
    </svg>`;

    const frostedPatch = await sharp(croppedPatch)
      .composite([{ input: Buffer.from(frostedSvg), left: 0, top: 0 }])
      .png()
      .toBuffer();

    return {
      input: frostedPatch,
      left: rect.left,
      top: rect.top,
    };
  };

  const overlays = await Promise.all([
    ...sanitizedPii.map((b) => buildOverlay(b, "PII")),
    ...sanitizedSecrets.map((b) => buildOverlay(b, "CLUE")),
  ]);

  const redactedBuffer = await sharp(orientedBuffer)
    .composite(overlays)
    .webp({ quality: 84 })
    .toBuffer();

  return {
    redactedBuffer,
    redactedCount: overlays.length,
    piiCount: sanitizedPii.length,
    secretCount: sanitizedSecrets.length,
  };
}

/**
 * Projects any internal item record onto a strictly spoiler-free `PublicItem` view,
 * guaranteeing hidden micro-defects, OCR identity strings, and vector embeddings are never exposed.
 */
export function stripPrivateEvidence(item: PublicItem): PublicItem {
  const safeSecretBoxes = sanitizeBoundingBoxes(item.secret_detail_bounding_boxes ?? []).map(
    (box) => ({
      ...box,
      label: "Masked Verification Clue",
    }),
  );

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
    secret_detail_bounding_boxes: safeSecretBoxes,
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
